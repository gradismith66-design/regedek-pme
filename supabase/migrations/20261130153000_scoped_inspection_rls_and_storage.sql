begin;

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
      select 1
      from public.pme_inspection_appointments a
      where a.pme_id = p_pme_id and a.inspector_id = (select auth.uid())
    )
    when 'reader' then private.staff_has_permission('pme.read') and exists (
      select 1
      from private.reader_pme_assignments x
      where x.pme_id = p_pme_id and x.reader_user_id = (select auth.uid())
    )
    when 'custom' then private.staff_has_permission('pme.read') and exists (
      select 1
      from private.reader_pme_assignments x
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
        select 1
        from public.pme_inspection_appointments a
        where a.pme_id = p_pme_id
          and a.inspector_id = (select auth.uid())
          and (p_appointment_id is null or a.id = p_appointment_id)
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
  select private.current_staff_role() in ('admin', 'supervisor', 'agent', 'custom')
    and private.staff_has_permission(p_permission)
    and (
      private.current_staff_role() in ('admin', 'supervisor')
      or private.can_read_pme(p_pme_id)
    )
$$;
revoke all on function private.can_write_inspection(bigint, text) from public, anon;
grant execute on function private.can_write_inspection(bigint, text) to authenticated;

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
        and private.can_read_inspection(r.pme_id, r.inspector_id, null)
    )
    else false
  end
$$;
revoke all on function private.can_read_inspection_attachment(bigint, bigint, bigint) from public, anon;
grant execute on function private.can_read_inspection_attachment(bigint, bigint, bigint) to authenticated;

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
    or not private.staff_has_permission('inspection.schedule')
    or p_path is null then
    return false;
  end if;

  if p_path ~* '^offline/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    operation_id := split_part(p_path, '/', 3)::uuid;
    return split_part(p_path, '/', 2) = (select auth.uid())::text
      and exists (
        select 1
        from public.pme_inspection_reports r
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
      select 1
      from public.pme_inspection_appointments a
      where a.id = parent_id
        and a.pme_id = path_pme_id
        and private.can_write_inspection(a.pme_id, 'inspection.schedule')
        and (
          a.inspector_id = (select auth.uid())
          or private.current_staff_role() in ('admin', 'supervisor')
        )
    );
  end if;

  return exists (
    select 1
    from public.pme_inspection_reports r
    where r.id = parent_id
      and r.pme_id = path_pme_id
      and private.can_write_inspection(r.pme_id, 'inspection.schedule')
      and (
        r.inspector_id = (select auth.uid())
        or private.current_staff_role() in ('admin', 'supervisor')
      )
  );
end;
$$;
revoke all on function private.can_upload_inspection_path(text) from public, anon;
grant execute on function private.can_upload_inspection_path(text) to authenticated;

create or replace function private.guard_pme_inspection_attachment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent_pme_id bigint;
  storage_metadata jsonb;
begin
  if auth.uid() is null or not private.can_access_inspections() then
    raise exception 'Accès interdit aux pièces jointes des inspections.';
  end if;

  if tg_op = 'INSERT' then
    if not private.can_write_inspection(new.pme_id, 'inspection.schedule') then
      raise exception 'Le rôle courant ne permet pas de joindre des fichiers aux inspections.';
    end if;

    if new.appointment_id is not null then
      select a.pme_id into parent_pme_id
      from public.pme_inspection_appointments a
      where a.id = new.appointment_id
        and (a.inspector_id = (select auth.uid())
          or private.current_staff_role() in ('admin', 'supervisor'));
    else
      select r.pme_id into parent_pme_id
      from public.pme_inspection_reports r
      where r.id = new.report_id
        and (r.inspector_id = (select auth.uid())
          or private.current_staff_role() in ('admin', 'supervisor'));
    end if;

    if parent_pme_id is null or parent_pme_id <> new.pme_id
      or not private.can_upload_inspection_path(new.storage_path) then
      raise exception 'La pièce jointe doit correspondre à une inspection autorisée.';
    end if;

    select o.metadata into storage_metadata
    from storage.objects o
    where o.bucket_id = 'pme-inspection-files'
      and o.name = new.storage_path;
    if storage_metadata is null
      or storage_metadata ->> 'mimetype' is distinct from new.mime_type
      or coalesce((storage_metadata ->> 'size')::bigint, -1) <> new.file_size then
      raise exception 'Les métadonnées du fichier ne correspondent pas à l’objet Storage.';
    end if;

    new.uploaded_by := auth.uid();
    new.uploaded_at := now();
  else
    if new.id is distinct from old.id
      or new.pme_id is distinct from old.pme_id
      or new.appointment_id is distinct from old.appointment_id
      or new.report_id is distinct from old.report_id
      or new.storage_path is distinct from old.storage_path
      or new.file_name is distinct from old.file_name
      or new.mime_type is distinct from old.mime_type
      or new.file_size is distinct from old.file_size
      or new.uploaded_by is distinct from old.uploaded_by
      or new.uploaded_at is distinct from old.uploaded_at
      or old.is_active is false
      or new.is_active is not false
      or new.deleted_by is distinct from auth.uid()
      or new.deleted_at is null
      or not private.can_write_inspection(old.pme_id, 'inspection.schedule') then
      raise exception 'Une pièce jointe ne peut être modifiée que pour son retrait autorisé.';
    end if;
    new.deleted_at := now();
  end if;
  return new;
end;
$$;
revoke all on function private.guard_pme_inspection_attachment() from public, anon, authenticated;

drop policy if exists "Staff can read registry" on public.pmes;
create policy "Scoped staff can read registry"
  on public.pmes for select to authenticated
  using (private.can_read_pme(id));

drop policy if exists "Staff can read their own profile" on public.staff_profiles;
create policy "Staff can read own profile and supervisors can read staff roles"
  on public.staff_profiles for select to authenticated
  using (user_id = (select auth.uid()) or private.current_staff_role() = 'supervisor');

drop policy if exists "Staff read inspection appointments" on public.pme_inspection_appointments;
create policy "Scoped staff read inspection appointments"
  on public.pme_inspection_appointments for select to authenticated
  using (private.can_read_inspection(pme_id, inspector_id, id));
drop policy if exists "Staff schedule inspections" on public.pme_inspection_appointments;
create policy "Authorized staff schedule inspections"
  on public.pme_inspection_appointments for insert to authenticated
  with check (
    private.can_write_inspection(pme_id, 'inspection.schedule')
    and created_by = (select auth.uid())
    and updated_by = (select auth.uid())
  );
drop policy if exists "Staff update scheduled inspections" on public.pme_inspection_appointments;
create policy "Authorized staff update scheduled inspections"
  on public.pme_inspection_appointments for update to authenticated
  using (private.can_write_inspection(pme_id, 'inspection.update'))
  with check (
    private.can_write_inspection(pme_id, 'inspection.update')
    and updated_by = (select auth.uid())
  );

drop policy if exists "Staff read inspection appointment history" on public.pme_inspection_appointment_history;
create policy "Scoped staff read inspection appointment history"
  on public.pme_inspection_appointment_history for select to authenticated
  using (exists (
    select 1
    from public.pme_inspection_appointments a
    where a.id = appointment_id
      and a.pme_id = public.pme_inspection_appointment_history.pme_id
      and private.can_read_inspection(a.pme_id, a.inspector_id, a.id)
  ));

drop policy if exists "Staff read inspection reports" on public.pme_inspection_reports;
create policy "Scoped staff read inspection reports"
  on public.pme_inspection_reports for select to authenticated
  using (private.can_read_inspection(pme_id, inspector_id, null));
drop policy if exists "Authorized users report inspections" on public.pme_inspection_reports;
create policy "Authorized staff report assigned inspections"
  on public.pme_inspection_reports for insert to authenticated
  with check (
    private.can_write_inspection(pme_id, 'inspection.create')
    and inspector_id = (select auth.uid())
    and length(trim(inspector_name)) > 0
    and exists (
      select 1 from public.pmes p
      where p.id = pme_id
        and p.archived_at is null
        and p.authorization_status = 'EN_ATTENTE_INSPECTION'
    )
  );

drop policy if exists "Staff read physical inspection documents" on public.pme_physical_inspection_documents;
create policy "Scoped staff read physical inspection documents"
  on public.pme_physical_inspection_documents for select to authenticated
  using (
    private.current_staff_role() = 'supervisor'
    or (private.staff_has_permission('inspection.read') and private.can_read_pme(pme_id))
  );
drop policy if exists "Staff add physical inspection documents" on public.pme_physical_inspection_documents;
create policy "Authorized staff add physical inspection documents"
  on public.pme_physical_inspection_documents for insert to authenticated
  with check (
    private.can_write_inspection(pme_id, 'inspection.documents.manage')
    and created_by = (select auth.uid())
    and updated_by = (select auth.uid())
  );
drop policy if exists "Staff update physical inspection documents" on public.pme_physical_inspection_documents;
create policy "Authorized staff update physical inspection documents"
  on public.pme_physical_inspection_documents for update to authenticated
  using (private.can_write_inspection(pme_id, 'inspection.documents.manage'))
  with check (
    private.can_write_inspection(pme_id, 'inspection.documents.manage')
    and updated_by = (select auth.uid())
  );
drop policy if exists "Staff read physical inspection document history" on public.pme_physical_inspection_document_history;
create policy "Scoped staff read physical inspection document history"
  on public.pme_physical_inspection_document_history for select to authenticated
  using (
    private.current_staff_role() = 'supervisor'
    or (private.staff_has_permission('inspection.read') and private.can_read_pme(pme_id))
  );

drop policy if exists "Authorized users read inspection attachments" on public.pme_inspection_attachments;
create policy "Scoped staff read inspection attachments"
  on public.pme_inspection_attachments for select to authenticated
  using (
    is_active and private.can_read_inspection_attachment(pme_id, appointment_id, report_id)
  );
drop policy if exists "Authorized users add inspection attachments" on public.pme_inspection_attachments;
create policy "Authorized staff add inspection attachments"
  on public.pme_inspection_attachments for insert to authenticated
  with check (
    private.can_write_inspection(pme_id, 'inspection.schedule')
    and uploaded_by = (select auth.uid())
  );
drop policy if exists "Authorized users remove inspection attachments" on public.pme_inspection_attachments;
create policy "Authorized staff remove inspection attachments"
  on public.pme_inspection_attachments for update to authenticated
  using (is_active and private.can_write_inspection(pme_id, 'inspection.schedule'))
  with check (
    not is_active
    and deleted_by = (select auth.uid())
    and private.can_write_inspection(pme_id, 'inspection.schedule')
  );
drop policy if exists "Authorized users read inspection attachment history" on public.pme_inspection_attachment_history;
create policy "Scoped staff read inspection attachment history"
  on public.pme_inspection_attachment_history for select to authenticated
  using (exists (
    select 1 from public.pme_inspection_attachments a
    where a.id = attachment_id
      and a.pme_id = public.pme_inspection_attachment_history.pme_id
      and private.can_read_inspection_attachment(a.pme_id, a.appointment_id, a.report_id)
  ));

drop policy if exists "Staff read PME documents" on public.pme_documents;
create policy "Scoped staff read PME documents"
  on public.pme_documents for select to authenticated
  using (
    private.current_staff_role() = 'supervisor'
    or (private.staff_has_permission('document.read') and private.can_read_pme(pme_id))
  );
drop policy if exists "Agents manage PME documents" on public.pme_documents;
create policy "Authorized staff add PME documents"
  on public.pme_documents for insert to authenticated
  with check (
    private.staff_has_permission('document.upload')
    and private.can_read_pme(pme_id)
  );
drop policy if exists "Agents update PME documents" on public.pme_documents;
create policy "Authorized staff update PME documents"
  on public.pme_documents for update to authenticated
  using (
    private.can_read_pme(pme_id)
    and (private.staff_has_permission('document.update') or private.staff_has_permission('document.review'))
  )
  with check (
    private.can_read_pme(pme_id)
    and (private.staff_has_permission('document.update') or private.staff_has_permission('document.review'))
  );
drop policy if exists "Admins delete PME documents" on public.pme_documents;
create policy "Authorized staff delete PME documents"
  on public.pme_documents for delete to authenticated
  using (private.can_read_pme(pme_id) and private.staff_has_permission('document.delete'));

drop policy if exists "Authorized users read inspection files" on storage.objects;
create policy "Scoped staff read inspection files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'pme-inspection-files'
    and exists (
      select 1
      from public.pme_inspection_attachments a
      where a.storage_path = name
        and a.is_active
        and private.can_read_inspection_attachment(a.pme_id, a.appointment_id, a.report_id)
    )
  );
drop policy if exists "Authorized users upload inspection files" on storage.objects;
create policy "Authorized staff upload inspection files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'pme-inspection-files'
    and private.can_upload_inspection_path(name)
  );
drop policy if exists "Authorized users remove inspection files" on storage.objects;
create policy "Authorized staff remove inspection files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'pme-inspection-files'
    and private.can_upload_inspection_path(name)
  );

drop policy if exists "Staff read PME document files" on storage.objects;
create policy "Scoped staff read PME document files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'pme-documents'
    and exists (
      select 1 from public.pme_documents d
      where d.storage_path = name
        and private.can_read_pme(d.pme_id)
        and (private.current_staff_role() = 'supervisor' or private.staff_has_permission('document.read'))
    )
  );
drop policy if exists "Agents upload PME document files" on storage.objects;
create policy "Authorized staff upload PME document files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'pme-documents'
    and name ~ '^[0-9]+/[0-9a-fA-F-]{36}-[A-Za-z0-9._-]+$'
    and exists (select 1 from public.pmes p where p.id = split_part(name, '/', 1)::bigint)
    and private.can_read_pme(split_part(name, '/', 1)::bigint)
    and private.staff_has_permission('document.upload')
  );
drop policy if exists "Agents update PME document files" on storage.objects;
create policy "Authorized staff update PME document files"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'pme-documents'
    and exists (select 1 from public.pme_documents d where d.storage_path = name and private.can_read_pme(d.pme_id))
    and private.staff_has_permission('document.update')
  )
  with check (
    bucket_id = 'pme-documents'
    and name ~ '^[0-9]+/[0-9a-fA-F-]{36}-[A-Za-z0-9._-]+$'
    and exists (select 1 from public.pmes p where p.id = split_part(name, '/', 1)::bigint)
    and private.can_read_pme(split_part(name, '/', 1)::bigint)
    and private.staff_has_permission('document.update')
  );
drop policy if exists "Admins delete PME document files" on storage.objects;
create policy "Authorized staff delete PME document files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'pme-documents'
    and (
      exists (select 1 from public.pme_documents d where d.storage_path = name and private.can_read_pme(d.pme_id))
      or (
        name ~ '^[0-9]+/'
        and exists (select 1 from public.pmes p where p.id = split_part(name, '/', 1)::bigint)
        and private.can_read_pme(split_part(name, '/', 1)::bigint)
      )
    )
    and private.staff_has_permission('document.delete')
  );

commit;
