begin;

insert into private.staff_permission_catalog(permission, label) values
  ('inspection.schedule.manage_assigned', 'Modifier ses propres rendez-vous d’inspection'),
  ('inspection.schedule.cancel', 'Annuler ses propres rendez-vous d’inspection')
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
        when private.is_super_admin() then array(
          select c.permission from private.staff_permission_catalog c order by c.permission
        )
        else array[]::text[]
      end
      when 'supervisor' then array(
        select permission
        from (
          values
            ('pme.read'), ('inspection.read'), ('document.read'), ('settings.read'), ('activity.read')
          union
          select g.permission
          from private.staff_permission_grants g
          where g.user_id = s.user_id
            and g.permission not in ('pme.archive', 'pme.delete', 'staff.manage')
        ) available(permission)
        order by permission
      )
      when 'agent' then array[
        'pme.read', 'pme.create', 'pme.update', 'pme.dossier.manage',
        'pme.authorization.manage', 'purchase.read', 'purchase.create',
        'purchase.update', 'document.read', 'document.upload',
        'document.update', 'document.review', 'inspection.read',
        'inspection.create', 'inspection.schedule', 'inspection.update',
        'inspection.documents.manage', 'settings.read'
      ]::text[]
      when 'inspecteur' then array[
        'pme.read', 'document.read', 'inspection.read', 'inspection.create',
        'inspection.attachments.manage', 'inspection.schedule.read',
        'inspection.schedule.validate', 'inspection.schedule.reject',
        'inspection.schedule.reschedule', 'inspection.schedule.manage_assigned',
        'inspection.schedule.cancel'
      ]::text[]
      when 'reader' then array[
        'pme.read', 'purchase.read', 'document.read', 'inspection.read', 'settings.read'
      ]::text[]
      when 'custom' then array(
        select permission
        from (
          values ('pme.read'), ('purchase.read'), ('document.read'), ('inspection.read'), ('settings.read')
          union
          select g.permission
          from private.staff_permission_grants g
          where g.user_id = s.user_id
            and g.permission not in ('pme.archive', 'pme.delete')
        ) available(permission)
        order by permission
      )
      else array[]::text[]
    end
    from public.staff_profiles s
    where s.user_id = (select auth.uid())
      and s.role = private.current_staff_role()
  ), array[]::text[])
$$;
revoke all on function private.current_staff_permissions() from public, anon;
grant execute on function private.current_staff_permissions() to authenticated;

create table if not exists public.pme_inspection_notifications (
  id bigint generated always as identity primary key,
  recipient_id uuid references auth.users(id) on delete set null,
  authorization_history_id bigint not null
    references public.pme_authorization_history(id) on delete restrict,
  pme_id bigint not null references public.pmes(id) on delete restrict,
  pme_name text not null,
  dossier_reference text not null,
  old_status text not null,
  new_status text not null,
  transition_reason text not null default '',
  validated_by uuid references auth.users(id) on delete set null,
  validated_by_name text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (authorization_history_id, recipient_id)
);

create index if not exists pme_inspection_notifications_recipient_created_idx
  on public.pme_inspection_notifications(recipient_id, created_at desc, id desc);

alter table public.pme_inspection_notifications enable row level security;
revoke all on public.pme_inspection_notifications from public, anon, authenticated;
grant select on public.pme_inspection_notifications to authenticated;
grant update (read_at) on public.pme_inspection_notifications to authenticated;

drop policy if exists "Inspectors read their PME inspection notifications"
  on public.pme_inspection_notifications;
create policy "Inspectors read their PME inspection notifications"
  on public.pme_inspection_notifications for select to authenticated
  using (
    recipient_id = (select auth.uid())
    and private.current_staff_role() = 'inspecteur'
    and private.staff_has_permission('inspection.schedule.read')
  );

drop policy if exists "Inspectors mark their notifications read"
  on public.pme_inspection_notifications;
create policy "Inspectors mark their notifications read"
  on public.pme_inspection_notifications for update to authenticated
  using (
    recipient_id = (select auth.uid())
    and private.current_staff_role() = 'inspecteur'
    and private.staff_has_permission('inspection.schedule.read')
    and read_at is null
  )
  with check (
    recipient_id = (select auth.uid())
    and private.current_staff_role() = 'inspecteur'
    and private.staff_has_permission('inspection.schedule.read')
    and read_at is not null
  );

create or replace function private.notify_inspectors_pme_ready()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  transition_event public.pme_authorization_history%rowtype;
  validator_name text;
begin
  if new.authorization_status is not distinct from old.authorization_status
     or new.authorization_status <> 'EN_ATTENTE_INSPECTION'
     or old.authorization_status <> 'EN_ETUDE_ADMINISTRATIVE' then
    return new;
  end if;

  select h.* into transition_event
  from public.pme_authorization_history h
  where h.pme_id = new.id
    and h.old_status = old.authorization_status
    and h.new_status = new.authorization_status
    and h.action = 'ETUDE_ADMINISTRATIVE_VALIDEE'
  order by h.id desc
  limit 1;

  if transition_event.id is null then
    raise exception using errcode = '55000',
      message = 'La transition vers l’inspection n’a pas généré son historique réglementaire.';
  end if;

  select coalesce(
    nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'name'), ''),
    u.email,
    'Agent administratif'
  )
  into validator_name
  from auth.users u
  where u.id = transition_event.actor_id;
  validator_name := coalesce(validator_name, 'Système');

  insert into public.pme_inspection_notifications(
    recipient_id, authorization_history_id, pme_id, pme_name, dossier_reference,
    old_status, new_status, transition_reason, validated_by, validated_by_name,
    created_at
  )
  select
    s.user_id, transition_event.id, new.id, new.nom,
    coalesce(nullif(new.authorization_reference, ''), nullif(new.num_aut, ''), 'PME-' || new.id::text),
    transition_event.old_status, transition_event.new_status,
    coalesce(transition_event.reason, ''), transition_event.actor_id, validator_name,
    transition_event.created_at
  from public.staff_profiles s
  join auth.users u on u.id = s.user_id
  where s.role = 'inspecteur'
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
  on conflict (authorization_history_id, recipient_id) do nothing;

  return new;
end;
$$;
revoke all on function private.notify_inspectors_pme_ready() from public, anon, authenticated;

drop trigger if exists pmes_notify_inspectors_ready on public.pmes;
create trigger pmes_notify_inspectors_ready
  after update of authorization_status on public.pmes
  for each row execute function private.notify_inspectors_pme_ready();

create or replace function public.list_inspector_pending_pmes()
returns table(
  pme_id bigint,
  pme_name text,
  dossier_reference text,
  address text,
  communes text,
  contact_name text,
  phone text,
  contact_role text,
  dossier_observations text,
  authorization_observations text,
  transmitted_at timestamptz,
  validated_by uuid,
  validated_by_name text,
  validation_reason text,
  required_documents jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'inspecteur'
     or not private.staff_has_permission('inspection.schedule.read') then
    raise exception using errcode = '42501',
      message = 'Cette liste est réservée aux agents inspecteurs habilités.';
  end if;

  return query
  select
    p.id,
    p.nom,
    coalesce(nullif(p.authorization_reference, ''), nullif(p.num_aut, ''), 'PME-' || p.id::text),
    p.adresse,
    p.communes,
    p.contact,
    p.tel,
    p.fonction,
    coalesce(p.dossier_observations, ''),
    coalesce(p.authorization_observations, ''),
    transition.created_at,
    transition.actor_id,
    coalesce(
      nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'full_name'), ''),
      nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'name'), ''),
      u.email,
      'Agent administratif'
    ),
    coalesce(transition.reason, ''),
    coalesce(documents.required_documents, '[]'::jsonb)
  from public.pmes p
  left join lateral (
    select h.created_at, h.actor_id, h.reason
    from public.pme_authorization_history h
    where h.pme_id = p.id
      and h.new_status = 'EN_ATTENTE_INSPECTION'
      and h.action = 'ETUDE_ADMINISTRATIVE_VALIDEE'
    order by h.created_at desc, h.id desc
    limit 1
  ) transition on true
  left join auth.users u on u.id = transition.actor_id
  left join lateral (
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'name', d.document_name,
        'status', d.status
      ) order by d.document_name
    ) as required_documents
    from public.pme_documents d
    where d.pme_id = p.id and d.is_required
  ) documents on true
  where p.archived_at is null
    and p.authorization_status = 'EN_ATTENTE_INSPECTION'
  order by transition.created_at nulls last, p.nom, p.id;
end;
$$;
revoke all on function public.list_inspector_pending_pmes() from public, anon;
grant execute on function public.list_inspector_pending_pmes() to authenticated;

create or replace function public.update_assigned_inspection_appointment_details(
  p_appointment_id bigint,
  p_scheduled_at timestamptz,
  p_location text,
  p_instructions text,
  p_reason text
)
returns setof public.pme_inspection_appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_appointment public.pme_inspection_appointments%rowtype;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
begin
  if v_actor is null
     or private.current_staff_role() is distinct from 'inspecteur'
     or not private.staff_has_permission('inspection.schedule.manage_assigned')
     or not private.staff_has_permission('inspection.schedule.read') then
    raise exception using errcode = '42501',
      message = 'La modification est réservée à l’inspecteur responsable du rendez-vous.';
  end if;
  if p_scheduled_at is null or p_scheduled_at <= now()
     or length(pg_catalog.btrim(coalesce(p_location, ''))) = 0
     or length(v_reason) = 0 then
    raise exception using errcode = '22023',
      message = 'Une date future, un lieu et un motif de modification sont obligatoires.';
  end if;

  select * into v_appointment
  from public.pme_inspection_appointments a
  where a.id = p_appointment_id
    and a.inspector_id = v_actor
  for update;
  if not found then
    raise exception using errcode = '42501',
      message = 'Rendez-vous introuvable ou non attribué à cet inspecteur.';
  end if;
  if v_appointment.status not in ('PLANIFIEE', 'VALIDEE', 'REPORTEE') then
    raise exception using errcode = '55000',
      message = 'Seul un rendez-vous à réaliser peut être modifié.';
  end if;

  update public.pme_inspection_appointments
  set scheduled_at = p_scheduled_at,
      location = pg_catalog.btrim(p_location),
      instructions = pg_catalog.btrim(coalesce(p_instructions, '')),
      status_reason = v_reason,
      updated_by = v_actor
  where id = p_appointment_id
  returning * into v_appointment;

  return next v_appointment;
end;
$$;
revoke all on function public.update_assigned_inspection_appointment_details(bigint, timestamptz, text, text, text) from public, anon;
grant execute on function public.update_assigned_inspection_appointment_details(bigint, timestamptz, text, text, text) to authenticated;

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
    if v_appointment.inspector_id is distinct from v_actor
       or not private.staff_has_permission('inspection.schedule.read')
       or (p_status = 'VALIDEE' and not private.staff_has_permission('inspection.schedule.validate'))
       or (p_status = 'REJETEE' and not private.staff_has_permission('inspection.schedule.reject'))
       or (p_status = 'REPORTEE' and not private.staff_has_permission('inspection.schedule.reschedule'))
       or (p_status = 'ANNULEE' and not private.staff_has_permission('inspection.schedule.cancel')) then
      raise exception using errcode = '42501',
        message = 'Cette action n’est pas autorisée pour ce rendez-vous ou cet inspecteur.';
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
    raise exception using errcode = '22023', message = 'Le motif de cette action est obligatoire.';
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

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'pme_inspection_notifications'
     ) then
    alter publication supabase_realtime add table public.pme_inspection_notifications;
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
