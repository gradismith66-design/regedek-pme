begin;

alter table public.pme_inspection_appointments
  add column if not exists validated_at timestamptz,
  add column if not exists validated_by uuid references auth.users(id) on delete set null,
  add column if not exists validation_reason text not null default '';

alter table public.pme_inspection_appointments
  drop constraint if exists pme_inspection_appointments_status_check;
alter table public.pme_inspection_appointments
  add constraint pme_inspection_appointments_status_check
  check (status in ('PLANIFIEE', 'VALIDEE', 'EFFECTUEE', 'REPORTEE', 'ANNULEE'));

alter table public.pme_inspection_appointments
  drop constraint if exists pme_inspection_appointments_validation_fields_check;
alter table public.pme_inspection_appointments
  add constraint pme_inspection_appointments_validation_fields_check
  check (
    status <> 'VALIDEE'
    or (
      validated_at is not null
      and validated_by is not null
      and length(pg_catalog.btrim(validation_reason)) > 0
    )
  );

alter table public.pme_inspection_appointment_history
  drop constraint if exists pme_inspection_appointment_history_action_check;
alter table public.pme_inspection_appointment_history
  add constraint pme_inspection_appointment_history_action_check
  check (action in ('PLANIFICATION', 'MODIFICATION', 'VALIDATION', 'REALISATION', 'REPORT', 'ANNULATION'));

create or replace function private.audit_pme_inspection_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action text;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Une session authentifiée est requise pour gérer une inspection.';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'PLANIFIEE' then
      raise exception using errcode = '22023', message = 'Une nouvelle inspection doit commencer au statut Planifiée.';
    end if;
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    if not exists (
      select 1 from public.staff_profiles s
      where s.user_id = new.inspector_id
        and s.role in ('admin', 'agent', 'inspecteur')
    ) then
      raise exception using errcode = '22023', message = 'L’inspecteur désigné doit avoir un rôle actif autorisé.';
    end if;
  else
    if new.pme_id is distinct from old.pme_id then
      raise exception using errcode = '22023', message = 'Une inspection planifiée ne peut pas être déplacée vers une autre PME.';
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
      raise exception using errcode = '22023', message = 'L’inspecteur désigné doit avoir un rôle actif autorisé.';
    end if;
  end if;

  if tg_when = 'AFTER' and tg_op = 'UPDATE' then
    v_action := case
      when new.status is distinct from old.status and new.status = 'VALIDEE' then 'VALIDATION'
      when new.status is distinct from old.status and new.status = 'EFFECTUEE' then 'REALISATION'
      when new.status is distinct from old.status and new.status = 'REPORTEE' then 'REPORT'
      when new.status is distinct from old.status and new.status = 'ANNULEE' then 'ANNULATION'
      when new.scheduled_at is distinct from old.scheduled_at then 'REPORT'
      else 'MODIFICATION'
    end;
    insert into public.pme_inspection_appointment_history(
      appointment_id, pme_id, action, before_data, after_data, actor_id
    ) values (new.id, new.pme_id, v_action, to_jsonb(old), to_jsonb(new), auth.uid());
  elsif tg_when = 'AFTER' then
    insert into public.pme_inspection_appointment_history(
      appointment_id, pme_id, action, after_data, actor_id
    ) values (new.id, new.pme_id, 'PLANIFICATION', to_jsonb(new), auth.uid());
  end if;
  return new;
end;
$$;
revoke all on function private.audit_pme_inspection_appointment() from public, anon, authenticated;

create or replace function public.transition_inspection_appointment(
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
  v_role text := private.current_staff_role();
  v_appointment public.pme_inspection_appointments%rowtype;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
begin
  if v_actor is null or v_role is null then
    raise exception using errcode = '42501', message = 'Une session active est requise.';
  end if;
  if p_status is null or p_status not in ('VALIDEE', 'REPORTEE', 'ANNULEE') then
    raise exception using errcode = '22023', message = 'Transition de statut invalide.';
  end if;

  select * into v_appointment
  from public.pme_inspection_appointments a
  where a.id = p_appointment_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Rendez-vous introuvable.';
  end if;

  if v_role = 'inspecteur' then
    if p_status not in ('REPORTEE', 'ANNULEE')
      or not private.staff_has_permission('inspection.read')
      or not private.staff_has_permission('inspection.create')
      or v_appointment.inspector_id is distinct from v_actor then
      raise exception using errcode = '42501', message = 'Cette transition n’est pas autorisée pour cette affectation.';
    end if;
  elsif not private.staff_has_permission('inspection.update')
    or not private.can_write_inspection(v_appointment.pme_id, 'inspection.update') then
    raise exception using errcode = '42501', message = 'La permission de modifier cette inspection est requise.';
  end if;

  if v_appointment.status not in ('PLANIFIEE', 'VALIDEE', 'REPORTEE') then
    raise exception using errcode = '55000', message = 'Cette inspection ne peut plus changer de statut.';
  end if;
  if p_status = 'VALIDEE' and v_appointment.status = 'VALIDEE' then
    raise exception using errcode = '55000', message = 'Cette inspection est déjà validée.';
  end if;
  if length(v_reason) = 0 then
    raise exception using errcode = '22023', message = 'Un motif est obligatoire pour cette action.';
  end if;
  if p_status = 'REPORTEE' and (p_scheduled_at is null or p_scheduled_at <= now()) then
    raise exception using errcode = '22023', message = 'La nouvelle date de report doit être dans le futur.';
  end if;

  update public.pme_inspection_appointments
  set status = p_status,
      scheduled_at = case when p_status = 'REPORTEE' then p_scheduled_at else scheduled_at end,
      status_reason = v_reason,
      status_observations = pg_catalog.btrim(coalesce(p_observations, '')),
      validation_reason = case when p_status = 'VALIDEE' then v_reason else validation_reason end,
      validated_at = case when p_status = 'VALIDEE' then now() else validated_at end,
      validated_by = case when p_status = 'VALIDEE' then v_actor else validated_by end,
      updated_by = v_actor
  where id = p_appointment_id
  returning * into v_appointment;

  return next v_appointment;
end;
$$;
revoke all on function public.transition_inspection_appointment(bigint, text, timestamptz, text, text) from public, anon;
grant execute on function public.transition_inspection_appointment(bigint, text, timestamptz, text, text) to authenticated;

revoke update on public.pme_inspection_appointments from authenticated;
grant update (scheduled_at, location, inspector_id, inspector_name, instructions, updated_by)
  on public.pme_inspection_appointments to authenticated;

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
      and a.status in ('PLANIFIEE', 'VALIDEE', 'REPORTEE')
  ) then
    raise exception using errcode = '42501', message = 'Le rendez-vous n’est pas attribué à cet inspecteur ou n’est plus ouvert.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_inspector_inspection_report() from public, anon, authenticated;

create or replace function private.complete_appointment_after_inspection_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.appointment_id is not null then
    update public.pme_inspection_appointments a
    set status = 'EFFECTUEE',
        status_reason = 'Compte rendu d’inspection enregistré.',
        status_observations = '',
        updated_by = coalesce(auth.uid(), new.inspector_id)
    where a.id = new.appointment_id
      and a.pme_id = new.pme_id
      and a.status in ('PLANIFIEE', 'VALIDEE', 'REPORTEE')
      and (
        a.inspector_id = new.inspector_id
        or (
          private.current_staff_role() in ('admin', 'supervisor')
          and private.can_write_inspection(new.pme_id, 'inspection.create')
        )
      );
  end if;
  return new;
end;
$$;
revoke all on function private.complete_appointment_after_inspection_report() from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;