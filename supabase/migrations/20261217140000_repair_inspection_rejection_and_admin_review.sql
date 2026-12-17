begin;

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

create or replace function private.require_verified_documents_for_inspection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_missing_documents text;
begin
  if old.authorization_status = 'EN_ETUDE_ADMINISTRATIVE'
     and new.authorization_status = 'EN_ATTENTE_INSPECTION' then
    if auth.uid() is null or not private.staff_has_permission('pme.authorization.manage') then
      raise exception using errcode = '42501',
        message = 'La permission de valider l’étude administrative est requise.';
    end if;
    if new.dossier_status not in ('DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT') then
      raise exception using errcode = '55000',
        message = 'Le dossier administratif doit être déclaré complet avant sa transmission à l’inspection.';
    end if;
    if not exists (
      select 1 from public.pme_documents d
      where d.pme_id = new.id and d.is_required
    ) then
      raise exception using errcode = '55000',
        message = 'Aucune pièce obligatoire n’est configurée pour ce dossier.';
    end if;

    select pg_catalog.string_agg(
      d.document_name || ': ' || pg_catalog.concat_ws(', ',
        case when d.status is distinct from 'VALIDE' then 'pièce non validée' end,
        case when d.storage_path is null then 'fichier absent' end,
        case when d.reviewed_by is null then 'agent vérificateur non enregistré' end
      ),
      '; ' order by d.document_name
    )
    into v_missing_documents
    from public.pme_documents d
    where d.pme_id = new.id
      and d.is_required
      and (
        d.status is distinct from 'VALIDE'
        or d.storage_path is null
        or d.reviewed_by is null
      );

    if v_missing_documents is not null then
      raise exception using errcode = '55000',
        message = 'Validation administrative impossible : ' || v_missing_documents || '.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.require_verified_documents_for_inspection() from public, anon, authenticated;

drop trigger if exists pmes_require_verified_documents_for_inspection on public.pmes;
create trigger pmes_require_verified_documents_for_inspection
  before update of authorization_status on public.pmes
  for each row execute function private.require_verified_documents_for_inspection();

notify pgrst, 'reload schema';
commit;
