-- DRAFT ONLY: this replaces duplicate permissive INSERT policies observed on
-- the official schema. It is outside supabase/migrations and was not run.
-- Recheck role behavior and obtain approval before execution.
begin;

drop policy if exists "Staff schedule inspections"
  on public.pme_inspection_appointments;
drop policy if exists "Authorized staff schedule inspections"
  on public.pme_inspection_appointments;

create policy "Authorized staff schedule inspections"
  on public.pme_inspection_appointments for insert to authenticated
  with check (
    (
      private.staff_has_permission('inspection.schedule')
      or (
        private.current_staff_role() = 'inspecteur'
        and private.staff_has_permission('inspection.schedule.manage_assigned')
      )
    )
    and private.can_write_inspection(pme_id, 'inspection.schedule')
    and created_by = (select auth.uid())
    and updated_by = (select auth.uid())
    and (
      private.current_staff_role() <> 'inspecteur'
      or (
        inspector_id = (select auth.uid())
        and private.is_active_pending_inspection(pme_id)
      )
    )
  );

commit;
