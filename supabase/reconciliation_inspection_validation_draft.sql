-- DRAFT ONLY: read-only audit found these prerequisites missing from the
-- official schema. This file is outside supabase/migrations and was not run.
-- Recheck the live schema and obtain approval before execution.
begin;

alter table public.pme_inspection_appointments
  add column if not exists validated_at timestamptz,
  add column if not exists validated_by uuid references auth.users(id) on delete set null,
  add column if not exists validation_reason text not null default '';

alter table public.pme_inspection_appointments
  drop constraint if exists pme_inspection_appointments_status_check;
alter table public.pme_inspection_appointments
  add constraint pme_inspection_appointments_status_check
  check (status in ('PLANIFIEE', 'VALIDEE', 'EFFECTUEE', 'REPORTEE', 'ANNULEE', 'REJETEE'));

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
  check (action in ('PLANIFICATION', 'MODIFICATION', 'VALIDATION', 'REALISATION', 'REPORT', 'ANNULATION', 'REJET'));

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
      when new.status is distinct from old.status and new.status = 'REJETEE' then 'REJET'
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

notify pgrst, 'reload schema';

commit;
