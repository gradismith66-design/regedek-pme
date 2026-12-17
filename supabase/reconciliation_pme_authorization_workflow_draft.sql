-- DRAFT ONLY: exact copy of the locally available authorization workflow
-- migration. It is outside supabase/migrations and was not run.
-- Recheck the live schema and obtain approval before execution.
begin;

alter table public.pmes
  add column if not exists authorization_submitted_to_dg_at timestamptz;

alter table public.pme_authorization_history
  add column if not exists action text,
  add column if not exists inspection_report_id bigint references public.pme_inspection_reports(id) on delete set null,
  add column if not exists submitted_to_dg_at timestamptz;

create or replace function private.audit_pme_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  authorization_changed boolean;
  status_changed boolean;
  report_id bigint;
  history_action text := 'MISE_A_JOUR';
begin
  if new.dossier_status is distinct from old.dossier_status
     or new.dossier_observations is distinct from old.dossier_observations then
    new.dossier_updated_at := now();
    new.dossier_updated_by := actor;
    insert into public.pme_dossier_history(pme_id,event_type,old_status,new_status,observations,actor_id)
    values (
      new.id,
      case when new.dossier_status is distinct from old.dossier_status then 'STATUT_DOSSIER' else 'OBSERVATION_DOSSIER' end,
      old.dossier_status,new.dossier_status,new.dossier_observations,actor
    );
  end if;

  authorization_changed :=
    new.authorization_status is distinct from old.authorization_status
    or new.authorization_reference is distinct from old.authorization_reference
    or new.authorization_issue_date is distinct from old.authorization_issue_date
    or new.authorization_expiry_date is distinct from old.authorization_expiry_date
    or new.authorization_observations is distinct from old.authorization_observations
    or new.non_compliance_reason is distinct from old.non_compliance_reason
    or new.authorization_change_reason is distinct from old.authorization_change_reason
    or new.authority_signer_name is distinct from old.authority_signer_name
    or new.authority_signer_title is distinct from old.authority_signer_title
    or new.authorization_submitted_to_dg_at is distinct from old.authorization_submitted_to_dg_at;
  status_changed := new.authorization_status is distinct from old.authorization_status;

  if authorization_changed then
    if old.authorization_status in ('AUTORISE', 'EXPIRE')
       and not private.is_super_admin()
       and (
         new.authorization_reference is distinct from old.authorization_reference
         or new.authorization_issue_date is distinct from old.authorization_issue_date
         or new.authorization_expiry_date is distinct from old.authorization_expiry_date
         or new.authority_signer_name is distinct from old.authority_signer_name
         or new.authority_signer_title is distinct from old.authority_signer_title
       ) then
      raise exception using errcode = '42501', message = 'Seul le Super Administrateur peut modifier les données d’une autorisation délivrée ou expirée.';
    end if;
    if not status_changed
       and new.authorization_submitted_to_dg_at is distinct from old.authorization_submitted_to_dg_at then
      raise exception using errcode = '42501', message = 'La date de transmission à la Direction Générale est générée par le circuit réglementaire.';
    end if;
    if actor is null then
      if not (
        old.authorization_status = 'AUTORISE'
        and new.authorization_status = 'EXPIRE'
        and old.authorization_expiry_date < (now() at time zone 'Africa/Kinshasa')::date
        and new.authorization_change_reason in (
          'Expiration automatique après la date de validité.',
          'Expiration automatique à la date de validité.'
        )
      ) then
        raise exception using errcode = '42501', message = 'Modification automatique de l’autorisation refusée.';
      end if;
      history_action := 'EXPIRATION';
    else
      if not private.staff_has_permission('pme.authorization.manage')
         and not (
           private.current_staff_role() = 'inspecteur'
           and private.staff_has_permission('inspection.create')
           and new.authorization_status in ('EN_ATTENTE_SIGNATURE', 'NON_CONFORME')
           and status_changed
         ) then
        raise exception using errcode = '42501', message = 'Le rôle courant ne permet pas de modifier les autorisations.';
      end if;

      if status_changed then
        if length(pg_catalog.btrim(coalesce(new.authorization_change_reason, ''))) = 0 then
          raise exception using errcode = '22023', message = 'Le motif du changement de statut est obligatoire.';
        end if;

        if old.authorization_status = 'EN_ETUDE_ADMINISTRATIVE'
           and new.authorization_status = 'EN_ATTENTE_INSPECTION' then
          if new.dossier_status not in ('DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT')
             or exists (
               select 1 from public.pme_documents d
               where d.pme_id = new.id
                 and d.is_required
                 and (d.status <> 'VALIDE' or d.storage_path is null)
             ) then
            raise exception using errcode = '55000', message = 'L’étude ne peut pas être validée : le dossier ou une pièce obligatoire est incomplet.';
          end if;
          history_action := 'ETUDE_ADMINISTRATIVE_VALIDEE';
        elsif old.authorization_status = 'EN_ATTENTE_INSPECTION'
              and new.authorization_status = 'EN_ATTENTE_SIGNATURE' then
          select r.id into report_id
          from public.pme_inspection_reports r
          join public.pme_inspection_appointments a
            on a.id = r.appointment_id and a.pme_id = r.pme_id
          where r.pme_id = new.id
            and a.status = 'EFFECTUEE'
          order by r.created_at desc, r.id desc
          limit 1;
          if report_id is null or not exists (
            select 1
            from public.pme_inspection_reports r
            join public.pme_inspection_appointments a
              on a.id = r.appointment_id and a.pme_id = r.pme_id
            where r.id = report_id
              and a.status = 'EFFECTUEE'
              and r.result in ('CONFORME', 'CONFORME_AVEC_OBSERVATIONS')
              and r.inspection_date is not null
              and r.visited_at is not null
              and length(pg_catalog.btrim(coalesce(r.inspector_name, ''))) > 0
              and length(pg_catalog.btrim(coalesce(r.observations, ''))) > 0
              and (
                private.current_staff_role() <> 'inspecteur'
                or (r.inspector_id = actor and a.inspector_id = actor)
              )
          ) then
            raise exception using errcode = '55000', message = 'Un compte rendu concluant, complet et lié à un rendez-vous effectué est requis.';
          end if;
          new.authorization_submitted_to_dg_at := now();
          history_action := 'INSPECTION_VALIDEE_TRANSMISE_DG';
        elsif new.authorization_status = 'NON_CONFORME'
              and old.authorization_status <> 'AUTORISE' then
          select r.id into report_id
          from public.pme_inspection_reports r
          join public.pme_inspection_appointments a
            on a.id = r.appointment_id and a.pme_id = r.pme_id
          where r.pme_id = new.id
            and a.status = 'EFFECTUEE'
          order by r.created_at desc, r.id desc
          limit 1;
          if report_id is null
             or not exists (
               select 1
               from public.pme_inspection_reports r
               join public.pme_inspection_appointments a
                 on a.id = r.appointment_id and a.pme_id = r.pme_id
               where r.id = report_id
                 and a.status = 'EFFECTUEE'
                 and r.result = 'NON_CONFORME'
                 and r.inspection_date is not null
                 and r.visited_at is not null
                 and length(pg_catalog.btrim(coalesce(r.inspector_name, ''))) > 0
                 and length(pg_catalog.btrim(coalesce(r.observations, ''))) > 0
                 and length(pg_catalog.btrim(coalesce(r.non_conformities, ''))) > 0
                 and (
                   private.current_staff_role() <> 'inspecteur'
                   or (r.inspector_id = actor and a.inspector_id = actor)
                 )
             )
             or length(pg_catalog.btrim(coalesce(new.non_compliance_reason, ''))) = 0 then
            raise exception using errcode = '55000', message = 'Un rapport d’inspection documentant les non-conformités et leur motif est requis.';
          end if;
          history_action := 'NON_CONFORMITE';
        elsif old.authorization_status = 'EN_ATTENTE_SIGNATURE'
              and new.authorization_status = 'AUTORISE' then
          if not private.is_super_admin() then
            raise exception using errcode = '42501', message = 'Seul un Super Administrateur habilité peut valider l’autorisation finale.';
          end if;
          if length(pg_catalog.btrim(coalesce(new.authorization_reference, ''))) = 0
             or new.authorization_issue_date is null
             or new.authorization_expiry_date is null
             or new.authorization_expiry_date < new.authorization_issue_date
             or length(pg_catalog.btrim(coalesce(new.authority_signer_name, ''))) = 0
             or length(pg_catalog.btrim(coalesce(new.authority_signer_title, ''))) = 0 then
            raise exception using errcode = '22023', message = 'Une autorisation officielle exige une référence, des dates cohérentes et l’identité/fonction du signataire.';
          end if;
          history_action := 'AUTORISATION_FINALE';
        elsif old.authorization_status = 'AUTORISE'
              and new.authorization_status = 'EXPIRE'
              and old.authorization_expiry_date < (now() at time zone 'Africa/Kinshasa')::date
              and new.authorization_change_reason in (
                'Expiration automatique après la date de validité.',
                'Expiration automatique à la date de validité.'
              ) then
          history_action := 'EXPIRATION';
        elsif old.authorization_status in ('NON_CONFORME', 'EXPIRE')
              and new.authorization_status = 'EN_ETUDE_ADMINISTRATIVE' then
          new.authorization_submitted_to_dg_at := null;
          history_action := 'REEXAMEN';
        else
          raise exception using errcode = '55000', message = 'Transition réglementaire interdite pour le statut actuel.';
        end if;
      end if;

      if new.authorization_status = 'AUTORISE' and (
        length(pg_catalog.btrim(coalesce(new.authorization_reference, ''))) = 0
        or new.authorization_issue_date is null
        or new.authorization_expiry_date is null
        or new.authorization_expiry_date < new.authorization_issue_date
        or length(pg_catalog.btrim(coalesce(new.authority_signer_name, ''))) = 0
        or length(pg_catalog.btrim(coalesce(new.authority_signer_title, ''))) = 0
      ) then
        raise exception using errcode = '22023', message = 'Une autorisation officielle exige une référence, des dates cohérentes et l’identité/fonction du signataire.';
      end if;
      if new.authorization_status = 'NON_CONFORME'
         and length(pg_catalog.btrim(coalesce(new.non_compliance_reason, ''))) = 0 then
        raise exception using errcode = '22023', message = 'Le motif de non-conformité est obligatoire.';
      end if;
    end if;

    new.authorization_updated_at := now();
    new.authorization_agent_id := actor;
    insert into public.pme_authorization_history(
      pme_id,old_status,new_status,reason,authorization_reference,issue_date,expiry_date,
      observations,signer_name,signer_title,actor_id,action,inspection_report_id,submitted_to_dg_at
    ) values (
      new.id,old.authorization_status,new.authorization_status,new.authorization_change_reason,
      new.authorization_reference,new.authorization_issue_date,new.authorization_expiry_date,
      new.authorization_observations,new.authority_signer_name,new.authority_signer_title,
      actor,history_action,report_id,
      coalesce(new.authorization_submitted_to_dg_at, old.authorization_submitted_to_dg_at)
    );
  end if;
  return new;
end;
$$;
revoke all on function private.audit_pme_admin_change() from public, anon, authenticated;

create or replace function public.transition_pme_authorization(
  p_pme_id bigint,
  p_new_status text,
  p_reason text,
  p_authorization_reference text default null,
  p_issue_date date default null,
  p_expiry_date date default null,
  p_signer_name text default null,
  p_signer_title text default null,
  p_observations text default null,
  p_non_compliance_reason text default null
)
returns public.pmes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_pme public.pmes%rowtype;
begin
  if v_actor is null or not private.staff_has_permission('pme.read') then
    raise exception using errcode = '42501', message = 'Une session autorisée est requise.';
  end if;
  if length(pg_catalog.btrim(coalesce(p_reason, ''))) = 0 then
    raise exception using errcode = '22023', message = 'Une justification est obligatoire.';
  end if;

  select * into v_pme
  from public.pmes p
  where p.id = p_pme_id and p.archived_at is null
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PME introuvable ou inaccessible.';
  end if;

  if p_new_status = 'EN_ATTENTE_INSPECTION' then
    if not private.staff_has_permission('pme.authorization.manage') then
      raise exception using errcode = '42501', message = 'La permission de gérer les autorisations est requise.';
    end if;
  elsif p_new_status = 'EN_ATTENTE_SIGNATURE' then
    if not (
      private.staff_has_permission('pme.authorization.manage')
      or (
        private.current_staff_role() = 'inspecteur'
        and private.staff_has_permission('inspection.create')
      )
    ) then
      raise exception using errcode = '42501', message = 'La permission de valider la réalisation de l’inspection est requise.';
    end if;
  elsif p_new_status = 'NON_CONFORME' then
    if not (
      private.staff_has_permission('pme.authorization.manage')
      or (
        private.current_staff_role() = 'inspecteur'
        and private.staff_has_permission('inspection.create')
      )
    ) then
      raise exception using errcode = '42501', message = 'La permission d’enregistrer une non-conformité est requise.';
    end if;
  elsif p_new_status = 'AUTORISE' then
    if not private.is_super_admin() then
      raise exception using errcode = '42501', message = 'Seul le Super Administrateur peut valider l’autorisation finale.';
    end if;
  elsif p_new_status = 'EN_ETUDE_ADMINISTRATIVE' then
    if not private.staff_has_permission('pme.authorization.manage') then
      raise exception using errcode = '42501', message = 'La permission de réexaminer l’autorisation est requise.';
    end if;
  else
    raise exception using errcode = '22023', message = 'Le statut cible n’est pas une transition réglementaire disponible.';
  end if;

  update public.pmes
  set authorization_status = p_new_status,
      authorization_change_reason = pg_catalog.btrim(p_reason),
      authorization_reference = coalesce(p_authorization_reference, authorization_reference),
      authorization_issue_date = coalesce(p_issue_date, authorization_issue_date),
      authorization_expiry_date = coalesce(p_expiry_date, authorization_expiry_date),
      authority_signer_name = coalesce(p_signer_name, authority_signer_name),
      authority_signer_title = coalesce(p_signer_title, authority_signer_title),
      authorization_observations = coalesce(p_observations, authorization_observations),
      non_compliance_reason = coalesce(p_non_compliance_reason, non_compliance_reason)
  where id = p_pme_id
  returning * into v_pme;

  return v_pme;
end;
$$;
revoke all on function public.transition_pme_authorization(bigint, text, text, text, date, date, text, text, text, text) from public, anon;
grant execute on function public.transition_pme_authorization(bigint, text, text, text, date, date, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
