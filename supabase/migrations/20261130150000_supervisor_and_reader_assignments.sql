begin;

alter table public.staff_profiles
  drop constraint if exists staff_profiles_role_check;
alter table public.staff_profiles
  add constraint staff_profiles_role_check
  check (role in ('admin', 'supervisor', 'agent', 'reader', 'custom', 'disabled'));

create table if not exists private.reader_pme_assignments (
  reader_user_id uuid not null references public.staff_profiles(user_id) on delete cascade,
  pme_id bigint not null references public.pmes(id) on delete cascade,
  assigned_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
  assigned_at timestamptz not null default now(),
  primary key (reader_user_id, pme_id)
);

alter table private.reader_pme_assignments enable row level security;
revoke all on private.reader_pme_assignments from public, anon, authenticated;

create or replace function private.current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.role
  from public.staff_profiles s
  join auth.users u on u.id = s.user_id
  where s.user_id = (select auth.uid())
    and s.role <> 'disabled'
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
$$;
revoke all on function private.current_staff_role() from public, anon;
grant execute on function private.current_staff_role() to authenticated;

create or replace function private.can_access_inspections()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_staff_role() in ('admin', 'supervisor', 'agent', 'reader', 'custom')
$$;
revoke all on function private.can_access_inspections() from public, anon;
grant execute on function private.can_access_inspections() to authenticated;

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
          values ('pme.read'), ('inspection.read'), ('document.read'), ('settings.read')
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

create or replace function public.my_permissions()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_staff_permissions()
$$;
revoke all on function public.my_permissions() from public, anon;
grant execute on function public.my_permissions() to authenticated;

create or replace function public.admin_set_staff_role(p_email text, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_user_id uuid;
  normalized_email text := lower(trim(p_email));
begin
  if private.current_staff_role() is distinct from 'admin' or not private.is_super_admin() then
    raise exception 'Seul le Super Admin actif peut gérer les rôles.';
  end if;
  if p_role not in ('admin', 'supervisor', 'agent', 'reader', 'custom', 'disabled') then
    raise exception 'Rôle invalide.';
  end if;
  if normalized_email = 'gradismith66@gmail.com' and p_role <> 'admin' then
    raise exception 'Le compte du Super Admin principal ne peut pas être désactivé ni rétrogradé.';
  end if;
  if p_role = 'admin' and normalized_email <> 'gradismith66@gmail.com' then
    raise exception 'Le rôle Super Admin est réservé à gradismith66@gmail.com.';
  end if;

  select u.id into target_user_id
  from auth.users u
  where lower(u.email) = normalized_email
    and u.deleted_at is null;
  if target_user_id is null then
    raise exception 'Aucun utilisateur Auth actif ne correspond à cette adresse.';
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
    and u.deleted_at is null;
  if target_user_id is null or target_role not in ('custom', 'supervisor') then
    raise exception 'La permission ne peut être modifiée que pour un compte personnalisé ou superviseur.';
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
begin
  if private.current_staff_role() is distinct from 'admin' or not private.is_super_admin() then
    raise exception 'Seul le Super Admin actif peut modifier les affectations des lecteurs.';
  end if;
  if p_reader_user_id is null or p_pme_id is null or p_assigned is null then
    raise exception 'Le lecteur, la PME et l’état de l’affectation sont obligatoires.';
  end if;
  if not exists (
    select 1 from public.staff_profiles s
    where s.user_id = p_reader_user_id and s.role = 'reader'
  ) then
    raise exception 'Le compte cible doit avoir le rôle Lecteur.';
  end if;
  if not exists (select 1 from public.pmes p where p.id = p_pme_id) then
    raise exception 'La PME demandée est introuvable.';
  end if;

  if p_assigned then
    insert into private.reader_pme_assignments(reader_user_id, pme_id, assigned_by)
    values (p_reader_user_id, p_pme_id, (select auth.uid()))
    on conflict (reader_user_id, pme_id) do nothing;
  else
    delete from private.reader_pme_assignments
    where reader_user_id = p_reader_user_id and pme_id = p_pme_id;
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
  order by a.reader_user_id, a.pme_id;
end;
$$;
revoke all on function public.admin_list_reader_pme_assignments() from public, anon;
grant execute on function public.admin_list_reader_pme_assignments() to authenticated;

commit;
