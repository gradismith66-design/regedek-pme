begin;

alter table public.pme_inspection_appointments
  add column if not exists status_reason text not null default '',
  add column if not exists status_observations text not null default '';

create or replace function private.guard_inspector_inspection_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() = 'inspecteur' and not exists (
    select 1
    from public.pme_inspection_appointments a
    where a.id = new.appointment_id
      and a.pme_id = new.pme_id
      and a.inspector_id = auth.uid()
      and new.inspector_id = auth.uid()
      and a.status in ('PLANIFIEE', 'REPORTEE')
  ) then
    raise exception using errcode = '42501', message = 'Le rendez-vous n’est pas attribué à cet inspecteur ou n’est plus ouvert.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_inspector_inspection_report() from public, anon, authenticated;

drop trigger if exists guard_inspector_inspection_report on public.pme_inspection_reports;
create trigger guard_inspector_inspection_report
  before insert on public.pme_inspection_reports
  for each row execute function private.guard_inspector_inspection_report();

create or replace function private.complete_appointment_after_inspection_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.appointment_id is not null then
    update public.pme_inspection_appointments
    set status = 'EFFECTUEE',
        status_reason = 'Compte rendu d’inspection enregistré.',
        status_observations = '',
        updated_by = coalesce(auth.uid(), new.inspector_id)
    where id = new.appointment_id
      and pme_id = new.pme_id
      and inspector_id = new.inspector_id
      and status in ('PLANIFIEE', 'REPORTEE');
  end if;
  return new;
end;
$$;
revoke all on function private.complete_appointment_after_inspection_report() from public, anon, authenticated;

drop trigger if exists complete_appointment_after_inspection_report on public.pme_inspection_reports;
create trigger complete_appointment_after_inspection_report
  after insert on public.pme_inspection_reports
  for each row execute function private.complete_appointment_after_inspection_report();

create or replace function public.update_assigned_inspection_appointment(
  p_appointment_id bigint,
  p_status text,
  p_scheduled_at timestamptz default null,
  p_reason text default '',
  p_observations text default ''
)
returns setof public.pme_inspection_appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_appointment public.pme_inspection_appointments%rowtype;
begin
  if v_actor is null
    or private.current_staff_role() is distinct from 'inspecteur'
    or not private.staff_has_permission('inspection.read')
    or not private.staff_has_permission('inspection.create') then
    raise exception using errcode = '42501', message = 'Action réservée à un agent inspecteur actif.';
  end if;

  if p_status is null or p_status not in ('REPORTEE', 'ANNULEE') then
    raise exception using errcode = '22023', message = 'Statut de transition invalide.';
  end if;
  if length(pg_catalog.btrim(coalesce(p_reason, ''))) = 0 then
    raise exception using errcode = '22023', message = 'Le motif est obligatoire.';
  end if;
  if p_status = 'REPORTEE' and (p_scheduled_at is null or p_scheduled_at <= now()) then
    raise exception using errcode = '22023', message = 'La nouvelle date doit être dans le futur.';
  end if;

  select * into v_appointment
  from public.pme_inspection_appointments a
  where a.id = p_appointment_id
    and a.inspector_id = v_actor
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'Rendez-vous introuvable ou non attribué à cet inspecteur.';
  end if;
  if v_appointment.status not in ('PLANIFIEE', 'REPORTEE') then
    raise exception using errcode = '55000', message = 'Seul un rendez-vous à réaliser peut être reporté ou annulé.';
  end if;

  update public.pme_inspection_appointments
  set status = p_status,
      scheduled_at = case when p_status = 'REPORTEE' then p_scheduled_at else scheduled_at end,
      status_reason = pg_catalog.btrim(p_reason),
      status_observations = pg_catalog.btrim(coalesce(p_observations, '')),
      updated_by = v_actor
  where id = p_appointment_id
  returning * into v_appointment;

  return next v_appointment;
end;
$$;
revoke all on function public.update_assigned_inspection_appointment(bigint, text, timestamptz, text, text) from public, anon;
grant execute on function public.update_assigned_inspection_appointment(bigint, text, timestamptz, text, text) to authenticated;

create or replace function public.activate_due_assigned_inspections()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_updated integer;
begin
  if v_actor is null
    or private.current_staff_role() is distinct from 'inspecteur'
    or not private.staff_has_permission('inspection.read') then
    raise exception using errcode = '42501', message = 'Action réservée à un agent inspecteur actif.';
  end if;

  update public.pme_inspection_appointments
  set status = 'PLANIFIEE',
      status_reason = '',
      status_observations = '',
      updated_by = v_actor
  where inspector_id = v_actor
    and status = 'REPORTEE'
    and scheduled_at <= now();

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;
revoke all on function public.activate_due_assigned_inspections() from public, anon;
grant execute on function public.activate_due_assigned_inspections() to authenticated;

notify pgrst, 'reload schema';

commit;
