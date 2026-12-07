begin;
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
commit;
