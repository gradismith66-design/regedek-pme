begin;
drop policy if exists "Authorized users add inspection attachments" on public.pme_inspection_attachments;
drop policy if exists "Inspectors add own report attachments" on public.pme_inspection_attachments;
create policy "Inspectors add own report attachments" on public.pme_inspection_attachments for insert to authenticated
  with check (
    private.current_staff_role() = 'inspecteur'
    and private.staff_has_permission('inspection.attachments.manage')
    and private.can_read_pme(pme_id)
    and uploaded_by = (select auth.uid())
    and report_id is not null
    and exists (
      select 1 from public.pme_inspection_reports r
      where r.id = report_id and r.pme_id = pme_inspection_attachments.pme_id
        and r.inspector_id = (select auth.uid())
    )
  );
commit;
