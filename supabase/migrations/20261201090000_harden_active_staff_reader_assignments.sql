begin;

create or replace function private.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_staff_role() = 'admin'
    and exists (
      select 1
      from auth.users u
      where u.id = (select auth.uid())
        and lower(u.email) in ('gradismith66@gmail.com', 'ootshudy@tuta.io')
        and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= now())
    )
$$;
revoke all on function private.is_super_admin() from public, anon;
grant execute on function private.is_super_admin() to authenticated;

create or replace function private.current_staff_permissions()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case s.role
      when 'admin' then case
        when private.is_super_admin() then array(
          select c.permission from private.staff_permission_catalog c order by c.permission
        )
        else array[]::text[]
      end
      when 'supervisor' then array(
        select permission
        from (
          values
            ('pme.read'), ('inspection.read'), ('document.read'),
            ('settings.read'), ('activity.read')
          union
          select g.permission
          from private.staff_permission_grants g
          where g.user_id = s.user_id
            and g.permission not in ('pme.archive', 'pme.delete', 'staff.manage')
        ) available(permission)
        order by permission
      )
      when 'agent' then array[
        'pme.read', 'pme.create', 'pme.update', 'pme.dossier.manage',
        'pme.authorization.manage', 'purchase.read', 'purchase.create',
        'purchase.update', 'document.read', 'document.upload',
        'document.update', 'document.review', 'inspection.read',
        'inspection.create', 'inspection.schedule', 'inspection.update',
        'inspection.documents.manage', 'settings.read'
      ]::text[]
      when 'reader' then array[
        'pme.read', 'purchase.read', 'document.read', 'inspection.read', 'settings.read'
      ]::text[]
      when 'custom' then array(
        select permission
        from (
          values ('pme.read'), ('purchase.read'), ('document.read'), ('inspection.read'), ('settings.read')
          union
          select g.permission
          from private.staff_permission_grants g
          where g.user_id = s.user_id
            and g.permission not in ('pme.archive', 'pme.delete')
        ) available(permission)
        order by permission
      )
      else array[]::text[]
    end
    from public.staff_profiles s
    where s.user_id = (select auth.uid())
      and s.role = private.current_staff_role()
  ), array[]::text[])
$$;
revoke all on function private.current_staff_permissions() from public, anon;
grant execute on function private.current_staff_permissions() to authenticated;

create table if not exists private.reader_pme_assignment_audit (
  id bigint generated always as identity primary key,
  reader_user_id uuid not null,
  pme_id bigint not null,
  action text not null check (action in ('ASSIGNED', 'REVOKED', 'ROLE_REMOVED')),
  previous_role text,
  new_role text,
  actor_id uuid,
  changed_at timestamptz not null default now()
);
alter table private.reader_pme_assignment_audit enable row level security;
revoke all on private.reader_pme_assignment_audit from public, anon, authenticated;

with removed_assignments as (
  delete from private.reader_pme_assignments a
  using public.staff_profiles s
  where s.user_id = a.reader_user_id
    and s.role not in ('reader', 'custom')
  returning a.reader_user_id, a.pme_id
)
insert into private.reader_pme_assignment_audit(
  reader_user_id, pme_id, action, previous_role, new_role
)
select removed.reader_user_id, removed.pme_id, 'ROLE_REMOVED', null, s.role
from removed_assignments removed
join public.staff_profiles s on s.user_id = removed.reader_user_id;

create or replace function private.cleanup_reader_assignments_on_role_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed_assignment record;
begin
  if old.role = 'reader' and new.role <> 'reader' then
    for removed_assignment in
      delete from private.reader_pme_assignments
      where reader_user_id = new.user_id
      returning pme_id
    loop
      insert into private.reader_pme_assignment_audit(
        reader_user_id, pme_id, action, previous_role, new_role, actor_id
      ) values (
        new.user_id, removed_assignment.pme_id, 'ROLE_REMOVED',
        old.role, new.role, auth.uid()
      );
    end loop;
  end if;
  return new;
end;
$$;
revoke all on function private.cleanup_reader_assignments_on_role_change() from public, anon, authenticated;
drop trigger if exists cleanup_reader_assignments_on_role_change on public.staff_profiles;
create trigger cleanup_reader_assignments_on_role_change
  after update of role on public.staff_profiles
  for each row
  when (old.role = 'reader' and new.role <> 'reader')
  execute function private.cleanup_reader_assignments_on_role_change();

create or replace function public.admin_set_staff_role(p_email text, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_user_id uuid;
  previous_role text;
  normalized_email text := lower(trim(p_email));
  removed_assignment record;
begin
  if private.current_staff_role() is distinct from 'admin' or not private.is_super_admin() then
    raise exception 'Seul le Super Admin actif peut gérer les rôles.';
  end if;
  if p_role is null or p_role not in ('admin', 'supervisor', 'agent', 'reader', 'custom', 'disabled') then
    raise exception 'Rôle invalide.';
  end if;
  if normalized_email in ('gradismith66@gmail.com', 'ootshudy@tuta.io') and p_role <> 'admin' then
    raise exception 'Un compte Super Admin protégé ne peut pas être rétrogradé par cette fonction.';
  end if;
  if p_role = 'admin' and normalized_email not in ('gradismith66@gmail.com', 'ootshudy@tuta.io') then
    raise exception 'Le rôle Super Admin est réservé aux comptes privilégiés existants.';
  end if;

  select u.id, s.role into target_user_id, previous_role
  from auth.users u
  left join public.staff_profiles s on s.user_id = u.id
  where lower(u.email) = normalized_email
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now());
  if target_user_id is null then
    raise exception 'Aucun utilisateur Auth actif ne correspond à cette adresse.';
  end if;

  if previous_role = 'reader' and p_role <> 'reader' then
    for removed_assignment in
      delete from private.reader_pme_assignments
      where reader_user_id = target_user_id
      returning pme_id
    loop
      insert into private.reader_pme_assignment_audit(
        reader_user_id, pme_id, action, previous_role, new_role, actor_id
      ) values (
        target_user_id, removed_assignment.pme_id, 'ROLE_REMOVED',
        previous_role, p_role, (select auth.uid())
      );
    end loop;
  end if;

  insert into public.staff_profiles(user_id, role)
  values (target_user_id, p_role)
  on conflict (user_id) do update set role = excluded.role;

  if p_role not in ('custom', 'supervisor') then
    delete from private.staff_permission_grants where user_id = target_user_id;
  end if;
end;
$$;
revoke all on function public.admin_set_staff_role(text, text) from public, anon;
grant execute on function public.admin_set_staff_role(text, text) to authenticated;

create or replace function public.admin_set_custom_permission(p_email text, p_permission text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_user_id uuid;
  target_role text;
  normalized_email text := lower(trim(p_email));
begin
  if private.current_staff_role() is distinct from 'admin' or not private.is_super_admin() then
    raise exception 'Seul le Super Admin actif peut modifier les permissions personnalisées.';
  end if;
  if p_permission in ('staff.manage', 'pme.archive', 'pme.delete')
     or not exists (select 1 from private.staff_permission_catalog c where c.permission = p_permission) then
    raise exception 'Permission personnalisée invalide.';
  end if;

  select u.id, s.role into target_user_id, target_role
  from auth.users u
  join public.staff_profiles s on s.user_id = u.id
  where lower(u.email) = normalized_email
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now());
  if target_user_id is null or target_role not in ('custom', 'supervisor') then
    raise exception 'La permission ne peut être modifiée que pour un compte personnalisé ou superviseur actif.';
  end if;

  if p_enabled then
    insert into private.staff_permission_grants(user_id, permission, granted_by)
    values (target_user_id, p_permission, (select auth.uid()))
    on conflict (user_id, permission) do nothing;
  else
    delete from private.staff_permission_grants
    where user_id = target_user_id and permission = p_permission;
  end if;
end;
$$;
revoke all on function public.admin_set_custom_permission(text, text, boolean) from public, anon;
grant execute on function public.admin_set_custom_permission(text, text, boolean) to authenticated;

create or replace function public.admin_set_reader_pme_assignment(
  p_reader_user_id uuid,
  p_pme_id bigint,
  p_assigned boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed_assignment record;
  target_role text;
begin
  if private.current_staff_role() is distinct from 'admin' or not private.is_super_admin() then
    raise exception 'Seul le Super Admin actif peut modifier les affectations des lecteurs.';
  end if;
  if p_reader_user_id is null or p_pme_id is null or p_assigned is null then
    raise exception 'Le lecteur, la PME et l’état de l’affectation sont obligatoires.';
  end if;

  if p_assigned then
    select s.role into target_role
    from public.staff_profiles s
    join auth.users u on u.id = s.user_id
    where s.user_id = p_reader_user_id
      and s.role = 'reader'
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now());
    if target_role is distinct from 'reader' then
      raise exception 'Le compte cible doit être un Lecteur actif.';
    end if;
    if not exists (select 1 from public.pmes p where p.id = p_pme_id) then
      raise exception 'La PME demandée est introuvable.';
    end if;

    insert into private.reader_pme_assignments(reader_user_id, pme_id, assigned_by)
    values (p_reader_user_id, p_pme_id, (select auth.uid()))
    on conflict (reader_user_id, pme_id) do nothing;
    if found then
      insert into private.reader_pme_assignment_audit(
        reader_user_id, pme_id, action, new_role, actor_id
      ) values (p_reader_user_id, p_pme_id, 'ASSIGNED', 'reader', (select auth.uid()));
    end if;
  else
    for removed_assignment in
      delete from private.reader_pme_assignments
      where reader_user_id = p_reader_user_id and pme_id = p_pme_id
      returning pme_id
    loop
      select s.role into target_role
      from public.staff_profiles s
      where s.user_id = p_reader_user_id;
      insert into private.reader_pme_assignment_audit(
        reader_user_id, pme_id, action, previous_role, actor_id
      ) values (
        p_reader_user_id, removed_assignment.pme_id, 'REVOKED', target_role, (select auth.uid())
      );
    end loop;
  end if;
end;
$$;
revoke all on function public.admin_set_reader_pme_assignment(uuid, bigint, boolean) from public, anon;
grant execute on function public.admin_set_reader_pme_assignment(uuid, bigint, boolean) to authenticated;

create or replace function public.admin_list_reader_pme_assignments()
returns table(reader_user_id uuid, pme_id bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'admin' or not private.is_super_admin() then
    raise exception using errcode = '42501', message = 'Seul le Super Admin actif peut consulter les affectations des lecteurs.';
  end if;

  return query
  select a.reader_user_id, a.pme_id
  from private.reader_pme_assignments a
  join public.staff_profiles s on s.user_id = a.reader_user_id and s.role = 'reader'
  join auth.users u on u.id = s.user_id
  where u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
  order by a.reader_user_id, a.pme_id;
end;
$$;
revoke all on function public.admin_list_reader_pme_assignments() from public, anon;
grant execute on function public.admin_list_reader_pme_assignments() to authenticated;

create or replace function public.admin_list_reader_pme_assignment_audit()
returns table(
  id bigint,
  reader_user_id uuid,
  pme_id bigint,
  action text,
  previous_role text,
  new_role text,
  actor_id uuid,
  changed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'admin' or not private.is_super_admin() then
    raise exception using errcode = '42501', message = 'Seul le Super Admin actif peut consulter le journal des affectations Lecteur–PME.';
  end if;

  return query
  select a.id, a.reader_user_id, a.pme_id, a.action, a.previous_role,
         a.new_role, a.actor_id, a.changed_at
  from private.reader_pme_assignment_audit a
  order by a.changed_at desc, a.id desc
  limit 500;
end;
$$;
revoke all on function public.admin_list_reader_pme_assignment_audit() from public, anon;
grant execute on function public.admin_list_reader_pme_assignment_audit() to authenticated;

commit;
