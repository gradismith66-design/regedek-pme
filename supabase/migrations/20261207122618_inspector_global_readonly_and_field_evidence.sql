begin;

-- Inspectors may read all active PME records while retaining no administrative write permissions.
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
      select 1 from public.pmes p where p.id = p_pme_id and p.archived_at is null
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

-- Keep the inspector grant read-only, and allow administrative document/history reads only.
update private.staff_permission_catalog
set label = 'Consulter les PME et préparer les inspections'
where permission = 'pme.read';
insert into private.staff_permission_catalog(permission, label)
values ('document.read', 'Consulter les documents administratifs autorisés')
on conflict (permission) do nothing;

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
        when private.is_super_admin() then array(select c.permission from private.staff_permission_catalog c order by c.permission)
        else array[]::text[] end
      when 'supervisor' then array(
        select permission from (
          values ('pme.read'), ('inspection.read'), ('document.read'), ('settings.read'), ('activity.read')
          union select g.permission from private.staff_permission_grants g
          where g.user_id = s.user_id and g.permission not in ('pme.archive', 'pme.delete', 'staff.manage')
        ) available(permission) order by permission)
      when 'agent' then array[
        'pme.read', 'pme.create', 'pme.update', 'pme.dossier.manage', 'pme.authorization.manage',
        'purchase.read', 'purchase.create', 'purchase.update', 'document.read', 'document.upload',
        'document.update', 'document.review', 'inspection.read', 'inspection.create',
        'inspection.schedule', 'inspection.update', 'inspection.documents.manage', 'settings.read']::text[]
      when 'inspecteur' then array[
        'pme.read', 'document.read', 'inspection.read', 'inspection.create',
        'inspection.attachments.manage']::text[]
      when 'reader' then array['pme.read', 'purchase.read', 'document.read', 'inspection.read', 'settings.read']::text[]
      when 'custom' then array(
        select permission from (
          values ('pme.read'), ('purchase.read'), ('document.read'), ('inspection.read'), ('settings.read')
          union select g.permission from private.staff_permission_grants g
          where g.user_id = s.user_id and g.permission not in ('pme.archive', 'pme.delete')
        ) available(permission) order by permission)
      else array[]::text[]
    end
    from public.staff_profiles s
    where s.user_id = (select auth.uid()) and s.role = private.current_staff_role()
  ), array[]::text[])
$$;
revoke all on function private.current_staff_permissions() from public, anon;
grant execute on function private.current_staff_permissions() to authenticated;

-- Add a read policy for PME inspection role; administrative update/delete policies remain permission-gated.
drop policy if exists "Scoped staff can read registry" on public.pmes;
create policy "Scoped staff can read registry"
  on public.pmes for select to authenticated
  using (private.staff_has_permission('pme.read') and private.can_read_pme(id));

drop policy if exists "Staff read dossier history" on public.pme_dossier_history;
create policy "Staff read dossier history" on public.pme_dossier_history for select to authenticated
  using (private.staff_has_permission('pme.read') and private.can_read_pme(pme_id));
drop policy if exists "Staff read authorization history" on public.pme_authorization_history;
create policy "Staff read authorization history" on public.pme_authorization_history for select to authenticated
  using (private.staff_has_permission('pme.read') and private.can_read_pme(pme_id));

drop policy if exists "Staff read inspection appointments" on public.pme_inspection_appointments;
drop policy if exists "Scoped staff read inspection appointments" on public.pme_inspection_appointments;
create policy "Scoped staff read inspection appointments" on public.pme_inspection_appointments
  for select to authenticated using (private.can_read_inspection(pme_id, inspector_id, id));
drop policy if exists "Authorized users read inspection attachments" on public.pme_inspection_attachments;
drop policy if exists "Scoped staff read inspection attachments" on public.pme_inspection_attachments;
create policy "Scoped staff read inspection attachments" on public.pme_inspection_attachments
  for select to authenticated using (private.can_read_inspection_attachment(pme_id, appointment_id, report_id));
drop policy if exists "Authorized users read inspection files" on storage.objects;
drop policy if exists "Scoped staff read inspection files" on storage.objects;
create policy "Scoped staff read inspection files" on storage.objects for select to authenticated
  using (bucket_id = 'pme-inspection-files' and exists (
    select 1 from public.pme_inspection_attachments a
    where a.storage_path = name and a.is_active
      and private.can_read_inspection_attachment(a.pme_id, a.appointment_id, a.report_id)
  ));
drop policy if exists "Authorized users upload inspection files" on storage.objects;
drop policy if exists "Authorized staff upload inspection files" on storage.objects;
create policy "Authorized staff upload inspection files" on storage.objects for insert to authenticated
  with check (bucket_id = 'pme-inspection-files' and private.can_upload_inspection_path(name));

-- Permit inspection reports on any active PME, with an optional appointment association.
-- Reports remain authored by the signed-in inspector; reports cannot be edited or deleted by inspectors.
drop policy if exists "Authorized staff report assigned inspections" on public.pme_inspection_reports;
drop policy if exists "Authorized users report inspections" on public.pme_inspection_reports;
create policy "Inspectors create field reports"
  on public.pme_inspection_reports for insert to authenticated
  with check (
    private.current_staff_role() = 'inspecteur'
    and private.staff_has_permission('inspection.create')
    and inspector_id = (select auth.uid())
    and length(trim(inspector_name)) > 0
    and private.can_read_pme(pme_id)
    and (appointment_id is null or exists (
      select 1 from public.pme_inspection_appointments a
      where a.id = appointment_id and a.pme_id = pme_inspection_reports.pme_id
        and a.inspector_id = (select auth.uid())
    ))
  );
drop policy if exists "Staff read inspection reports" on public.pme_inspection_reports;
drop policy if exists "Scoped staff read inspection reports" on public.pme_inspection_reports;
create policy "Scoped staff read inspection reports"
  on public.pme_inspection_reports for select to authenticated
  using (private.can_read_inspection(pme_id, inspector_id, appointment_id));

alter table public.pme_inspection_reports
  add column if not exists recommendations text not null default '',
  add column if not exists follow_up text not null default '',
  add column if not exists non_conformities text not null default '';
alter table public.pme_inspection_attachments
  add column if not exists capture_source text not null default 'gallery',
  add column if not exists captured_at timestamptz,
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists location_status text not null default 'unavailable';
alter table public.pme_inspection_attachments
  add constraint pme_inspection_attachments_capture_source_check
    check (capture_source in ('camera', 'gallery')),
  add constraint pme_inspection_attachments_location_status_check
    check (location_status in ('captured', 'denied', 'unavailable')),
  add constraint pme_inspection_attachments_coordinates_pair_check
    check ((latitude is null and longitude is null) or
      (latitude between -90 and 90 and longitude between -180 and 180));

-- Storage remains private. Revoke TRUNCATE from API roles; RLS does not govern TRUNCATE.
revoke truncate on public.pmes, public.pme_documents, public.pme_inspection_reports,
  public.pme_inspection_appointments, public.pme_inspection_attachments from authenticated, anon, public;

commit;
