begin;

-- Match the migration already applied to the official project.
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
      select 1 from public.pmes p where p.id = p_pme_id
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

alter table public.pme_inspection_reports
  add column if not exists visit_latitude double precision,
  add column if not exists visit_longitude double precision,
  add column if not exists visit_location_status text not null default 'unavailable';
do $$ begin
  alter table public.pme_inspection_reports
    add constraint pme_inspection_reports_visit_location_status_check
      check (visit_location_status in ('captured', 'denied', 'unavailable')),
    add constraint pme_inspection_reports_visit_coordinates_check
      check ((visit_latitude is null) = (visit_longitude is null)
        and (visit_latitude is null or (visit_latitude between -90 and 90 and visit_longitude between -180 and 180)));
exception when duplicate_object then null;
end $$;

commit;
