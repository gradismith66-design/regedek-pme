create or replace function public.save_inspector_visit_report(
  p_operation_id uuid, p_pme_id bigint, p_result text, p_observations text,
  p_inspection_date date, p_inspector_name text, p_visited_at timestamptz,
  p_recommendations text, p_follow_up text, p_non_conformities text,
  p_visit_latitude double precision, p_visit_longitude double precision,
  p_visit_location_status text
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
  if v_actor is null or private.current_staff_role() <> 'inspecteur'
    or not private.staff_has_permission('inspection.create')
    or not private.can_read_pme(p_pme_id) then
    raise exception using errcode = '42501', message = 'Accès inspecteur ou PME refusé.';
  end if;
  if p_operation_id is null or p_pme_id is null
    or p_result not in ('CONFORME', 'CONFORME_AVEC_OBSERVATIONS', 'NON_CONFORME', 'REINSPECTION_REQUISE')
    or length(pg_catalog.btrim(coalesce(p_observations, ''))) = 0
    or length(pg_catalog.btrim(coalesce(p_inspector_name, ''))) = 0
    or p_visit_location_status not in ('captured', 'denied', 'unavailable')
    or ((p_visit_latitude is null) <> (p_visit_longitude is null))
    or (p_visit_latitude is not null and (p_visit_latitude < -90 or p_visit_latitude > 90 or p_visit_longitude < -180 or p_visit_longitude > 180)) then
    raise exception using errcode = '22023', message = 'Le rapport ou les coordonnées transmises sont invalides.';
  end if;
  insert into public.pme_inspection_reports (
    client_operation_id, appointment_id, pme_id, result, observations, inspection_date,
    inspector_id, inspector_name, visited_at, recommendations, follow_up, non_conformities,
    visit_latitude, visit_longitude, visit_location_status
  ) values (
    p_operation_id, null, p_pme_id, p_result, pg_catalog.btrim(p_observations),
    coalesce(p_inspection_date, (now() at time zone 'Africa/Kinshasa')::date),
    v_actor, pg_catalog.btrim(p_inspector_name), p_visited_at,
    coalesce(p_recommendations, ''), coalesce(p_follow_up, ''), coalesce(p_non_conformities, ''),
    p_visit_latitude, p_visit_longitude, p_visit_location_status
  ) on conflict (client_operation_id) where client_operation_id is not null do nothing
  returning * into v_report;
  if v_report.id is null then
    select * into v_report from public.pme_inspection_reports r where r.client_operation_id = p_operation_id;
    if not found or v_report.inspector_id is distinct from v_actor or v_report.pme_id is distinct from p_pme_id then
      raise exception using errcode = '40001', message = 'Identifiant de synchronisation déjà utilisé.';
    end if;
  end if;
  return v_report;
end;
$$;
revoke all on function public.save_inspector_visit_report(uuid, bigint, text, text, date, text, timestamptz, text, text, text, double precision, double precision, text) from public, anon;
grant execute on function public.save_inspector_visit_report(uuid, bigint, text, text, date, text, timestamptz, text, text, text, double precision, double precision, text) to authenticated;
