begin;

insert into private.staff_permission_catalog(permission, label) values
  ('inspection.schedule.read', 'Consulter les planifications et rendez-vous d’inspection'),
  ('inspection.schedule.validate', 'Valider les rendez-vous d’inspection'),
  ('inspection.schedule.reject', 'Rejeter les rendez-vous d’inspection'),
  ('inspection.schedule.reschedule', 'Reporter les rendez-vous d’inspection')
on conflict (permission) do update set label = excluded.label;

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
        'inspection.attachments.manage', 'inspection.schedule.read',
        'inspection.schedule.validate', 'inspection.schedule.reject',
        'inspection.schedule.reschedule']::text[]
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

drop policy if exists "Inspectors read all inspection schedules" on public.pme_inspection_appointments;
create policy "Inspectors read all inspection schedules"
  on public.pme_inspection_appointments for select to authenticated
  using (
    private.current_staff_role() = 'inspecteur'
    and private.staff_has_permission('inspection.schedule.read')
  );

drop policy if exists "Inspectors read all inspection schedule history" on public.pme_inspection_appointment_history;
create policy "Inspectors read all inspection schedule history"
  on public.pme_inspection_appointment_history for select to authenticated
  using (
    private.current_staff_role() = 'inspecteur'
    and private.staff_has_permission('inspection.schedule.read')
    and exists (
      select 1 from public.pme_inspection_appointments a
      where a.id = appointment_id
        and a.pme_id = public.pme_inspection_appointment_history.pme_id
    )
  );

alter table public.pme_inspection_appointments
  drop constraint if exists pme_inspection_appointments_status_check;
alter table public.pme_inspection_appointments
  add constraint pme_inspection_appointments_status_check
  check (status in ('PLANIFIEE', 'VALIDEE', 'EFFECTUEE', 'REPORTEE', 'ANNULEE', 'REJETEE'));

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
  if p_status is null or p_status not in ('VALIDEE', 'REJETEE', 'REPORTEE', 'ANNULEE') then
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
    if (p_status = 'VALIDEE' and not private.staff_has_permission('inspection.schedule.validate'))
      or (p_status = 'REJETEE' and not private.staff_has_permission('inspection.schedule.reject'))
      or (p_status = 'REPORTEE' and not private.staff_has_permission('inspection.schedule.reschedule'))
      or p_status = 'ANNULEE'
      or not private.staff_has_permission('inspection.schedule.read') then
      raise exception using errcode = '42501', message = 'Cette transition n’est pas autorisée pour votre compte inspecteur.';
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

notify pgrst, 'reload schema';

commit;