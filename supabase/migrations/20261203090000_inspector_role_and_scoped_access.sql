begin;

alter table public.staff_profiles
  drop constraint if exists staff_profiles_role_check;
alter table public.staff_profiles
  add constraint staff_profiles_role_check
  check (role in ('admin', 'supervisor', 'agent', 'inspecteur', 'reader', 'custom', 'disabled'));

insert into private.staff_permission_catalog(permission, label)
values ('inspection.attachments.manage', 'Ajouter des pièces aux inspections attribuées')
on conflict (permission) do nothing;

create unique index if not exists pme_inspection_appointments_id_pme_uidx
  on public.pme_inspection_appointments(id, pme_id);
alter table public.pme_inspection_reports
  add column if not exists appointment_id bigint;
alter table public.pme_inspection_reports
  drop constraint if exists pme_inspection_reports_appointment_scope_fkey;
alter table public.pme_inspection_reports
  add constraint pme_inspection_reports_appointment_scope_fkey
  foreign key (appointment_id, pme_id)
  references public.pme_inspection_appointments(id, pme_id)
  on delete restrict;
alter table public.pme_physical_inspection_documents
  add column if not exists appointment_id bigint;
alter table public.pme_physical_inspection_documents
  drop constraint if exists pme_physical_inspection_documents_appointment_scope_fkey;
alter table public.pme_physical_inspection_documents
  add constraint pme_physical_inspection_documents_appointment_scope_fkey
  foreign key (appointment_id, pme_id)
  references public.pme_inspection_appointments(id, pme_id)
  on delete restrict;

create table if not exists private.reader_pme_assignments (
  reader_user_id uuid not null references public.staff_profiles(user_id) on delete cascade,
  pme_id bigint not null references public.pmes(id) on delete cascade,
  assigned_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
  assigned_at timestamptz not null default now(),
  primary key (reader_user_id, pme_id)
);
alter table private.reader_pme_assignments enable row level security;
revoke all on private.reader_pme_assignments from public, anon, authenticated;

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
  select private.current_staff_role() in ('admin', 'supervisor', 'agent', 'inspecteur', 'reader', 'custom')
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
      when 'inspecteur' then array[
        'pme.read', 'inspection.read', 'inspection.create',
        'inspection.attachments.manage'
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
  if p_role is null or p_role not in ('admin', 'supervisor', 'agent', 'inspecteur', 'reader', 'custom', 'disabled') then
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

create or replace function public.admin_log_staff_invitation(p_email text, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_super_admin() then
    raise exception 'Seul le Super Admin peut inviter des utilisateurs.';
  end if;
  if p_role not in ('agent', 'inspecteur', 'reader', 'custom') then
    raise exception 'Rôle d’invitation invalide.';
  end if;
  perform private.log_staff_activity(
    'staff.invited', 'staff', lower(trim(p_email)), null, null,
    jsonb_build_object('role', p_role)
  );
end;
$$;
revoke all on function public.admin_log_staff_invitation(text, text) from public, anon;
grant execute on function public.admin_log_staff_invitation(text, text) to authenticated;

create or replace function private.can_read_pme(p_pme_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case private.current_staff_role()
    when 'supervisor' then true
    when 'admin' then private.staff_has_permission('pme.read')
    when 'agent' then private.staff_has_permission('pme.read') and exists (
      select 1 from public.pme_inspection_appointments a
      where a.pme_id = p_pme_id and a.inspector_id = (select auth.uid())
    )
    when 'inspecteur' then private.staff_has_permission('pme.read') and exists (
      select 1 from public.pme_inspection_appointments a
      where a.pme_id = p_pme_id and a.inspector_id = (select auth.uid())
    )
    when 'reader' then private.staff_has_permission('pme.read') and exists (
      select 1 from private.reader_pme_assignments x
      where x.pme_id = p_pme_id and x.reader_user_id = (select auth.uid())
    )
    when 'custom' then private.staff_has_permission('pme.read') and exists (
      select 1 from private.reader_pme_assignments x
      where x.pme_id = p_pme_id and x.reader_user_id = (select auth.uid())
    )
    else false
  end
$$;
revoke all on function private.can_read_pme(bigint) from public, anon;
grant execute on function private.can_read_pme(bigint) to authenticated;

create or replace function private.can_read_inspection(
  p_pme_id bigint,
  p_inspector_id uuid,
  p_appointment_id bigint default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case private.current_staff_role()
    when 'supervisor' then true
    when 'admin' then private.staff_has_permission('inspection.read')
    when 'agent' then private.staff_has_permission('inspection.read') and (
      p_inspector_id = (select auth.uid())
      or exists (
        select 1 from public.pme_inspection_appointments a
        where a.pme_id = p_pme_id and a.inspector_id = (select auth.uid())
          and (p_appointment_id is null or a.id = p_appointment_id)
      )
    )
    when 'inspecteur' then private.staff_has_permission('inspection.read') and (
      p_inspector_id = (select auth.uid())
      or (
        p_appointment_id is not null
        and exists (
        select 1 from public.pme_inspection_appointments a
        where a.pme_id = p_pme_id and a.inspector_id = (select auth.uid())
          and a.id = p_appointment_id
        )
      )
    )
    when 'reader' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
    when 'custom' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
    else false
  end
$$;
revoke all on function private.can_read_inspection(bigint, uuid, bigint) from public, anon;
grant execute on function private.can_read_inspection(bigint, uuid, bigint) to authenticated;

create or replace function private.can_write_inspection(p_pme_id bigint, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_staff_role() in ('admin', 'supervisor', 'agent', 'inspecteur', 'custom')
    and (
      private.staff_has_permission(p_permission)
      or (
        p_permission = 'inspection.schedule'
        and private.current_staff_role() = 'inspecteur'
        and private.staff_has_permission('inspection.attachments.manage')
      )
    )
    and (
      private.current_staff_role() in ('admin', 'supervisor')
      or private.can_read_pme(p_pme_id)
    )
$$;
revoke all on function private.can_write_inspection(bigint, text) from public, anon;
grant execute on function private.can_write_inspection(bigint, text) to authenticated;

create or replace function private.can_read_physical_inspection_document(
  p_pme_id bigint,
  p_appointment_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case private.current_staff_role()
    when 'supervisor' then true
    when 'admin' then private.staff_has_permission('inspection.read')
    when 'agent' then private.staff_has_permission('inspection.read')
      and p_appointment_id is not null
      and exists (
        select 1 from public.pme_inspection_appointments a
        where a.id = p_appointment_id and a.pme_id = p_pme_id
          and a.inspector_id = (select auth.uid())
      )
    when 'inspecteur' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
      and p_appointment_id is not null
      and exists (
          select 1 from public.pme_inspection_appointments a
          where a.id = p_appointment_id and a.pme_id = p_pme_id
            and a.inspector_id = (select auth.uid())
      )
    when 'reader' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
    when 'custom' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
    else false
  end
$$;
revoke all on function private.can_read_physical_inspection_document(bigint, bigint) from public, anon;
grant execute on function private.can_read_physical_inspection_document(bigint, bigint) to authenticated;

create or replace function private.can_read_inspection_attachment(
  p_pme_id bigint,
  p_appointment_id bigint,
  p_report_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.current_staff_role() = 'supervisor' then true
    when p_appointment_id is not null then exists (
      select 1
      from public.pme_inspection_appointments a
      where a.id = p_appointment_id
        and a.pme_id = p_pme_id
        and private.can_read_inspection(a.pme_id, a.inspector_id, a.id)
    )
    when p_report_id is not null then exists (
      select 1
      from public.pme_inspection_reports r
      where r.id = p_report_id
        and r.pme_id = p_pme_id
        and private.can_read_inspection(r.pme_id, r.inspector_id, r.appointment_id)
    )
    else false
  end
$$;
revoke all on function private.can_read_inspection_attachment(bigint, bigint, bigint) from public, anon;
grant execute on function private.can_read_inspection_attachment(bigint, bigint, bigint) to authenticated;

create or replace function private.is_active_pending_inspection(p_pme_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.pmes p
    where p.id = p_pme_id
      and p.archived_at is null
      and p.authorization_status = 'EN_ATTENTE_INSPECTION'
  )
    and private.staff_has_permission('inspection.create')
    and private.can_read_pme(p_pme_id)
$$;
revoke all on function private.is_active_pending_inspection(bigint) from public, anon;
grant execute on function private.is_active_pending_inspection(bigint) to authenticated;

create or replace function public.inspector_assigned_pmes()
returns table(
  id bigint,
  nom text,
  type text,
  authorization_status text,
  adresse text,
  communes text,
  contact text,
  tel text,
  email text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'inspecteur'
    or not private.staff_has_permission('inspection.read') then
    raise exception using errcode = '42501', message = 'Réservé aux agents inspecteurs actifs.';
  end if;
  return query
  select distinct p.id, p.nom, p.type, p.authorization_status,
         p.adresse, p.communes, p.contact, p.tel, p.email
  from public.pmes p
  join public.pme_inspection_appointments a on a.pme_id = p.id
  where a.inspector_id = (select auth.uid())
  order by p.nom, p.id;
end;
$$;
revoke all on function public.inspector_assigned_pmes() from public, anon;
grant execute on function public.inspector_assigned_pmes() to authenticated;

create or replace function public.inspector_dashboard_stats()
returns table(
  total_pmes bigint,
  authorized_pmes bigint,
  pending_inspection_pmes bigint,
  inspected_pmes bigint,
  non_compliant_pmes bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'inspecteur'
    or not private.staff_has_permission('inspection.read') then
    raise exception using errcode = '42501', message = 'Réservé aux agents inspecteurs actifs.';
  end if;
  return query
  with active_pmes as (
    select p.id, p.authorization_status
    from public.pmes p
    where p.archived_at is null
  ), inspected as (
    select distinct r.pme_id
    from public.pme_inspection_reports r
    join active_pmes p on p.id = r.pme_id
  ), non_compliant as (
    select p.id
    from active_pmes p
    where p.authorization_status = 'NON_CONFORME'
    union
    select r.pme_id
    from public.pme_inspection_reports r
    join active_pmes p on p.id = r.pme_id
    where r.result = 'NON_CONFORME'
  )
  select
    (select count(*) from active_pmes),
    (select count(*) from active_pmes where authorization_status = 'AUTORISE'),
    (select count(*) from active_pmes where authorization_status = 'EN_ATTENTE_INSPECTION'),
    (select count(*) from inspected),
    (select count(*) from non_compliant);
end;
$$;
revoke all on function public.inspector_dashboard_stats() from public, anon;
grant execute on function public.inspector_dashboard_stats() to authenticated;

create or replace function private.can_upload_inspection_path(p_path text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  path_pme_id bigint;
  parent_kind text;
  parent_id bigint;
  operation_id uuid;
begin
  if auth.uid() is null or not private.can_access_inspections()
    or not (
      private.staff_has_permission('inspection.schedule')
      or private.staff_has_permission('inspection.attachments.manage')
    )
    or p_path is null then
    return false;
  end if;

  if p_path ~* '^offline/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    operation_id := split_part(p_path, '/', 3)::uuid;
    return split_part(p_path, '/', 2) = (select auth.uid())::text
      and exists (
        select 1 from public.pme_inspection_reports r
        where r.client_operation_id = operation_id
          and r.inspector_id = (select auth.uid())
          and private.can_write_inspection(r.pme_id, 'inspection.schedule')
      );
  end if;

  if p_path !~ '^[0-9]+/(appointment|report)-[0-9]+/[0-9a-fA-F-]{36}-[A-Za-z0-9._-]+$' then
    return false;
  end if;
  path_pme_id := split_part(p_path, '/', 1)::bigint;
  parent_kind := split_part(split_part(p_path, '/', 2), '-', 1);
  parent_id := split_part(split_part(p_path, '/', 2), '-', 2)::bigint;

  if parent_kind = 'appointment' then
    return exists (
      select 1 from public.pme_inspection_appointments a
      where a.id = parent_id and a.pme_id = path_pme_id
        and private.can_write_inspection(a.pme_id, 'inspection.schedule')
        and (a.inspector_id = (select auth.uid())
          or private.current_staff_role() in ('admin', 'supervisor'))
    );
  end if;
  return exists (
    select 1 from public.pme_inspection_reports r
    where r.id = parent_id and r.pme_id = path_pme_id
      and private.can_write_inspection(r.pme_id, 'inspection.schedule')
      and (r.inspector_id = (select auth.uid())
        or private.current_staff_role() in ('admin', 'supervisor'))
  );
end;
$$;
revoke all on function private.can_upload_inspection_path(text) from public, anon;
grant execute on function private.can_upload_inspection_path(text) to authenticated;

create or replace function private.audit_pme_inspection_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Une session authentifiée est requise pour gérer une inspection.';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    if not exists (
      select 1 from public.staff_profiles s
      where s.user_id = new.inspector_id
        and s.role in ('admin', 'agent', 'inspecteur')
    ) then
      raise exception 'L’inspecteur désigné doit avoir un rôle actif autorisé.';
    end if;
  else
    if new.pme_id is distinct from old.pme_id then
      raise exception 'Une inspection planifiée ne peut pas être déplacée vers une autre PME.';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
    new.updated_by := auth.uid();
    if not exists (
      select 1 from public.staff_profiles s
      where s.user_id = new.inspector_id
        and s.role in ('admin', 'agent', 'inspecteur')
    ) then
      raise exception 'L’inspecteur désigné doit avoir un rôle actif autorisé.';
    end if;
  end if;
  if tg_when = 'AFTER' and tg_op = 'UPDATE' then
    insert into public.pme_inspection_appointment_history(
      appointment_id, pme_id, action, before_data, after_data, actor_id
    ) values (new.id, new.pme_id, 'MODIFICATION', to_jsonb(old), to_jsonb(new), auth.uid());
  elsif tg_when = 'AFTER' then
    insert into public.pme_inspection_appointment_history(
      appointment_id, pme_id, action, after_data, actor_id
    ) values (new.id, new.pme_id, 'PLANIFICATION', to_jsonb(new), auth.uid());
  end if;
  return new;
end;
$$;

create or replace function public.list_inspection_agents()
returns table (user_id uuid, email text, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.user_id, u.email::text, s.role
  from public.staff_profiles s
  join auth.users u on u.id = s.user_id
  where s.role in ('admin', 'agent', 'inspecteur')
    and private.staff_has_permission('inspection.schedule')
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
  order by case s.role when 'agent' then 0 when 'inspecteur' then 1 else 2 end, lower(u.email)
$$;
revoke all on function public.list_inspection_agents() from public, anon;
grant execute on function public.list_inspection_agents() to authenticated;

drop policy if exists "Scoped staff can read registry" on public.pmes;
create policy "Scoped staff can read registry"
  on public.pmes for select to authenticated
  using (
    private.current_staff_role() <> 'inspecteur'
    and private.can_read_pme(id)
  );

drop policy if exists "Staff read dossier history" on public.pme_dossier_history;
create policy "Staff read dossier history"
  on public.pme_dossier_history for select to authenticated
  using (
    private.current_staff_role() <> 'inspecteur'
    and private.staff_has_permission('pme.read')
  );
drop policy if exists "Staff read authorization history" on public.pme_authorization_history;
create policy "Staff read authorization history"
  on public.pme_authorization_history for select to authenticated
  using (
    private.current_staff_role() <> 'inspecteur'
    and private.staff_has_permission('pme.read')
  );

drop policy if exists "Scoped staff read inspection reports" on public.pme_inspection_reports;
create policy "Scoped staff read inspection reports"
  on public.pme_inspection_reports for select to authenticated
  using (private.can_read_inspection(pme_id, inspector_id, appointment_id));

drop policy if exists "Staff read PME moratoria" on public.pme_moratoria;
create policy "Staff read PME moratoria"
  on public.pme_moratoria for select to authenticated
  using (
    private.current_staff_role() <> 'inspecteur'
    and private.staff_has_permission('pme.read')
  );
drop policy if exists "Staff read PME moratorium files" on storage.objects;
create policy "Staff read PME moratorium files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'pme-moratoria'
    and private.current_staff_role() <> 'inspecteur'
    and private.staff_has_permission('pme.read')
  );

drop policy if exists "Authorized staff schedule inspections" on public.pme_inspection_appointments;
create policy "Authorized staff schedule inspections"
  on public.pme_inspection_appointments for insert to authenticated
  with check (
    private.staff_has_permission('inspection.schedule')
    and private.can_write_inspection(pme_id, 'inspection.schedule')
    and created_by = (select auth.uid())
    and updated_by = (select auth.uid())
  );

drop policy if exists "Authorized staff report assigned inspections" on public.pme_inspection_reports;
create policy "Authorized staff report assigned inspections"
  on public.pme_inspection_reports for insert to authenticated
  with check (
    private.can_write_inspection(pme_id, 'inspection.create')
    and inspector_id = (select auth.uid())
    and length(trim(inspector_name)) > 0
    and private.is_active_pending_inspection(pme_id)
    and (
      private.current_staff_role() not in ('agent', 'inspecteur')
      or (
        appointment_id is not null
        and exists (
          select 1 from public.pme_inspection_appointments a
          where a.id = public.pme_inspection_reports.appointment_id
            and a.pme_id = public.pme_inspection_reports.pme_id
            and a.inspector_id = (select auth.uid())
        )
      )
    )
  );

drop policy if exists "Authorized staff remove inspection attachments" on public.pme_inspection_attachments;
create policy "Authorized staff remove inspection attachments"
  on public.pme_inspection_attachments for update to authenticated
  using (
    is_active
    and private.staff_has_permission('inspection.schedule')
    and private.can_write_inspection(pme_id, 'inspection.schedule')
  )
  with check (
    not is_active
    and deleted_by = (select auth.uid())
    and private.staff_has_permission('inspection.schedule')
    and private.can_write_inspection(pme_id, 'inspection.schedule')
  );

create or replace function private.inspection_file_has_active_attachment(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.pme_inspection_attachments a
    where a.storage_path = p_path
      and a.is_active
  )
$$;
revoke all on function private.inspection_file_has_active_attachment(text) from public, anon;
grant execute on function private.inspection_file_has_active_attachment(text) to authenticated;

drop policy if exists "Authorized staff remove inspection files" on storage.objects;
create policy "Authorized staff remove inspection files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'pme-inspection-files'
    and private.staff_has_permission('inspection.schedule')
    and private.can_upload_inspection_path(name)
    and not private.inspection_file_has_active_attachment(name)
  );

alter table public.pme_inspection_reports
  drop constraint if exists pme_inspection_reports_result_check;
alter table public.pme_inspection_reports
  add constraint pme_inspection_reports_result_check
  check (result in ('CONFORME', 'CONFORME_AVEC_OBSERVATIONS', 'NON_CONFORME', 'REINSPECTION_REQUISE'));

drop function if exists public.sync_offline_inspection_report(uuid, bigint, text, text, date, text, bigint);
create function public.sync_offline_inspection_report(
  p_operation_id uuid,
  p_pme_id bigint,
  p_result text,
  p_observations text,
  p_inspection_date date,
  p_inspector_name text,
  p_appointment_id bigint
)
returns public.pme_inspection_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_report public.pme_inspection_reports%rowtype;
begin
  if v_actor is null or not private.can_access_inspections()
    or not private.can_read_pme(p_pme_id)
    or not private.staff_has_permission('inspection.create') then
    raise exception using errcode = '42501', message = 'Permission ou affectation d’inspection refusée.';
  end if;
  if p_operation_id is null or p_pme_id is null or p_result is null
    or p_result not in ('CONFORME', 'CONFORME_AVEC_OBSERVATIONS', 'NON_CONFORME', 'REINSPECTION_REQUISE')
    or length(pg_catalog.btrim(coalesce(p_observations, ''))) = 0
    or length(pg_catalog.btrim(coalesce(p_inspector_name, ''))) = 0 then
    raise exception using errcode = '22023', message = 'Le compte rendu transmis est incomplet ou invalide.';
  end if;
  if private.current_staff_role() in ('agent', 'inspecteur')
    and (
      p_appointment_id is null
      or not exists (
        select 1 from public.pme_inspection_appointments a
        where a.id = p_appointment_id and a.pme_id = p_pme_id
          and a.inspector_id = v_actor
      )
    ) then
    raise exception using errcode = '42501', message = 'Le rendez-vous ne vous est pas attribué ou n’appartient pas à cette PME.';
  end if;
  insert into public.pme_inspection_reports (
    client_operation_id, appointment_id, pme_id, result, observations,
    inspection_date, inspector_id, inspector_name
  )
  select p_operation_id, p_appointment_id, p_pme_id, p_result,
    pg_catalog.btrim(p_observations),
    coalesce(p_inspection_date, (now() at time zone 'Africa/Kinshasa')::date),
    v_actor, pg_catalog.btrim(p_inspector_name)
  where private.is_active_pending_inspection(p_pme_id)
  on conflict (client_operation_id) where client_operation_id is not null do nothing
  returning * into v_report;
  if v_report.id is null then
    select * into v_report from public.pme_inspection_reports r
    where r.client_operation_id = p_operation_id;
    if found then
      if v_report.inspector_id is distinct from v_actor
        or v_report.pme_id is distinct from p_pme_id
        or v_report.appointment_id is distinct from p_appointment_id
        or v_report.result is distinct from p_result
        or v_report.observations is distinct from pg_catalog.btrim(p_observations)
        or v_report.inspection_date is distinct from coalesce(p_inspection_date, v_report.inspection_date)
        or v_report.inspector_name is distinct from pg_catalog.btrim(p_inspector_name) then
        raise exception using errcode = '40001', message = 'Le brouillon a changé ou son identifiant a déjà été utilisé.';
      end if;
      return v_report;
    end if;
    raise exception using errcode = '40001', message = 'La PME n’existe plus, est archivée, n’est plus attribuée ou n’est plus en attente d’inspection.';
  end if;
  return v_report;
end;
$$;
revoke all on function public.sync_offline_inspection_report(uuid, bigint, text, text, date, text, bigint) from public, anon;
grant execute on function public.sync_offline_inspection_report(uuid, bigint, text, text, date, text, bigint) to authenticated;

create or replace function public.register_offline_inspection_attachment(
  p_operation_id uuid,
  p_report_id bigint,
  p_pme_id bigint,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_file_size bigint
)
returns public.pme_inspection_attachments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_attachment public.pme_inspection_attachments%rowtype;
begin
  if v_actor is null or not private.can_access_inspections()
    or not private.can_read_pme(p_pme_id)
    or not (
      private.staff_has_permission('inspection.schedule')
      or private.staff_has_permission('inspection.attachments.manage')
    ) then
    raise exception using errcode = '42501', message = 'Permission ou affectation de pièce d’inspection refusée.';
  end if;
  if p_operation_id is null or p_report_id is null or p_pme_id is null
    or p_file_name is null or length(pg_catalog.btrim(p_file_name)) = 0
    or p_mime_type is null or p_mime_type not in ('image/jpeg', 'image/png', 'application/pdf')
    or p_file_size is null or p_file_size < 1 or p_file_size > 10485760
    or p_storage_path is null
    or p_storage_path !~ ('^offline/' || v_actor::text || '/' || p_operation_id::text || '/[0-9a-f-]{36}$') then
    raise exception using errcode = '22023', message = 'La pièce jointe transmise est invalide.';
  end if;
  if not exists (
    select 1 from public.pme_inspection_reports r
    where r.id = p_report_id and r.client_operation_id = p_operation_id
      and r.pme_id = p_pme_id and r.inspector_id = v_actor
  ) then
    raise exception using errcode = '42501', message = 'Le compte rendu ne correspond pas à cette opération.';
  end if;
  select * into v_attachment from public.pme_inspection_attachments a
  where a.storage_path = p_storage_path;
  if found then
    if v_attachment.report_id is distinct from p_report_id
      or v_attachment.pme_id is distinct from p_pme_id
      or v_attachment.uploaded_by is distinct from v_actor
      or v_attachment.file_name is distinct from p_file_name
      or v_attachment.mime_type is distinct from p_mime_type
      or v_attachment.file_size is distinct from p_file_size
      or not v_attachment.is_active then
      raise exception using errcode = '40001', message = 'Le chemin de fichier est déjà lié à une autre pièce.';
    end if;
    return v_attachment;
  end if;
  if not private.can_upload_inspection_path(p_storage_path) then
    raise exception using errcode = '42501', message = 'Le chemin Storage ne correspond pas à une inspection attribuée.';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'pme-inspection-files' and o.name = p_storage_path
      and o.metadata ->> 'mimetype' = p_mime_type
      and coalesce((o.metadata ->> 'size')::bigint, -1) = p_file_size
  ) then
    raise exception using errcode = 'P0002', message = 'Le fichier doit être téléversé et ses métadonnées vérifiées avant son enregistrement.';
  end if;
  insert into public.pme_inspection_attachments (
    pme_id, report_id, storage_path, file_name, mime_type, file_size, uploaded_by
  ) values (
    p_pme_id, p_report_id, p_storage_path, pg_catalog.btrim(p_file_name),
    p_mime_type, p_file_size, v_actor
  )
  on conflict (storage_path) do nothing
  returning * into v_attachment;
  if v_attachment.id is null then
    select * into v_attachment from public.pme_inspection_attachments a
    where a.storage_path = p_storage_path;
    if not found or v_attachment.report_id is distinct from p_report_id
      or v_attachment.pme_id is distinct from p_pme_id
      or v_attachment.uploaded_by is distinct from v_actor
      or v_attachment.file_name is distinct from p_file_name
      or v_attachment.mime_type is distinct from p_mime_type
      or v_attachment.file_size is distinct from p_file_size
      or not v_attachment.is_active then
      raise exception using errcode = '40001', message = 'Conflit lors de l’enregistrement de la pièce jointe.';
    end if;
  end if;
  return v_attachment;
end;
$$;
revoke all on function public.register_offline_inspection_attachment(uuid, bigint, bigint, text, text, text, bigint) from public, anon;
grant execute on function public.register_offline_inspection_attachment(uuid, bigint, bigint, text, text, text, bigint) to authenticated;

do $$
declare
  active_target_count integer;
begin
  select count(*) into active_target_count
  from auth.users u
  where lower(u.email) in ('moyelac@gmail.com', 'bembodieudonne01@gmail.com')
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now());
  if active_target_count <> 2 then
    raise exception 'Les deux comptes inspecteurs doivent exister et être actifs avant l’attribution du rôle.';
  end if;
end;
$$;

insert into public.staff_profiles(user_id, role)
select u.id, 'inspecteur'
from auth.users u
where lower(u.email) in ('moyelac@gmail.com', 'bembodieudonne01@gmail.com')
  and u.deleted_at is null
  and (u.banned_until is null or u.banned_until <= now())
on conflict (user_id) do update set role = excluded.role;

delete from private.staff_permission_grants g
using public.staff_profiles s
join auth.users u on u.id = s.user_id
where g.user_id = s.user_id
  and s.role = 'inspecteur'
  and lower(u.email) in ('moyelac@gmail.com', 'bembodieudonne01@gmail.com');

commit;
