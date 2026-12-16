begin;

do $$
declare
  missing_accounts text[];
begin
  select array_agg(expected.email order by expected.email)
  into missing_accounts
  from (values
    ('papyfataki500@gmail.com'),
    ('franckbienvenulubaki@gmail.com'),
    ('adolphesese4@gmail.com')
  ) as expected(email)
  where not exists (
    select 1 from auth.users u where lower(u.email) = expected.email
  );

  if coalesce(cardinality(missing_accounts), 0) > 0 then
    raise exception 'Comptes Auth absents pour les agents administratifs : %',
      array_to_string(missing_accounts, ', ');
  end if;
end
$$;

insert into public.staff_profiles(user_id, role)
select u.id,
       case lower(u.email)
         when 'adolphesese4@gmail.com' then 'custom'
         else 'agent'
       end
from auth.users u
where lower(u.email) in (
  'papyfataki500@gmail.com',
  'franckbienvenulubaki@gmail.com',
  'adolphesese4@gmail.com'
)
on conflict (user_id) do update
set role = excluded.role;

create or replace function private.is_designated_admin_workflow_agent(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_profiles s
    join auth.users u on u.id = s.user_id
    where s.user_id = p_user_id
      and s.role in ('agent', 'custom')
      and lower(u.email) in (
        'papyfataki500@gmail.com',
        'franckbienvenulubaki@gmail.com',
        'adolphesese4@gmail.com'
      )
  )
$$;
revoke all on function private.is_designated_admin_workflow_agent(uuid) from public, anon, authenticated;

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
        else array[]::text[] end
      when 'supervisor' then array(
        select permission from (
          values ('pme.read'), ('inspection.read'), ('document.read'), ('settings.read'), ('activity.read')
          union
          select g.permission from private.staff_permission_grants g
          where g.user_id = s.user_id
            and g.permission not in ('pme.archive', 'pme.delete', 'staff.manage')
        ) available(permission) order by permission
      )
      when 'agent' then array[
        'pme.read', 'pme.create', 'pme.update', 'purchase.read', 'purchase.create',
        'purchase.update', 'document.read', 'inspection.read', 'inspection.create',
        'inspection.schedule', 'inspection.update', 'inspection.documents.manage', 'settings.read'
      ]::text[] || case
        when private.is_designated_admin_workflow_agent(s.user_id) then array[
          'pme.dossier.manage', 'pme.authorization.manage', 'document.upload',
          'document.update', 'document.review'
        ]::text[]
        else array[]::text[]
      end
      when 'inspecteur' then array[
        'pme.read', 'document.read', 'inspection.read', 'inspection.create',
        'inspection.attachments.manage', 'inspection.schedule.read',
        'inspection.schedule.validate', 'inspection.schedule.reject',
        'inspection.schedule.reschedule', 'inspection.schedule.manage_assigned',
        'inspection.schedule.cancel'
      ]::text[] || coalesce((
        select array_agg(g.permission)
        from private.staff_permission_grants g
        where g.user_id = s.user_id
          and g.permission = 'inspection.schedule.assign'
      ), array[]::text[])
      when 'reader' then array[
        'pme.read', 'purchase.read', 'document.read', 'inspection.read', 'settings.read'
      ]::text[]
      when 'custom' then array(
        select permission from (
          values ('pme.read'), ('purchase.read'), ('document.read'), ('inspection.read'), ('settings.read')
          union
          select g.permission from private.staff_permission_grants g
          where g.user_id = s.user_id and g.permission not in ('pme.archive', 'pme.delete')
        ) available(permission) order by permission
      )
      else array[]::text[]
    end
    from public.staff_profiles s
    where s.user_id = (select auth.uid()) and s.role = private.current_staff_role()
  ), array[]::text[])
$$;
revoke all on function private.current_staff_permissions() from public, anon;
grant execute on function private.current_staff_permissions() to authenticated;

insert into private.staff_permission_grants(user_id, permission, granted_by)
select s.user_id, permission.permission, (select auth.uid())
from public.staff_profiles s
join auth.users u on u.id = s.user_id
cross join (values
  ('pme.dossier.manage'),
  ('pme.authorization.manage'),
  ('document.upload'),
  ('document.update'),
  ('document.review')
) as permission(permission)
where lower(u.email) = 'adolphesese4@gmail.com'
  and s.role = 'custom'
on conflict (user_id, permission) do nothing;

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
    when 'agent' then private.staff_has_permission('pme.read') and (
      (
        private.is_designated_admin_workflow_agent((select auth.uid()))
        and private.staff_has_permission('pme.authorization.manage')
        and exists (select 1 from public.pmes p where p.id = p_pme_id and p.archived_at is null)
      )
      or exists (
        select 1 from public.pme_inspection_appointments a
        where a.pme_id = p_pme_id and a.inspector_id = (select auth.uid())
      )
    )
    when 'inspecteur' then private.staff_has_permission('pme.read') and exists (
      select 1 from public.pmes p where p.id = p_pme_id and p.archived_at is null
    )
    when 'reader' then private.staff_has_permission('pme.read') and exists (
      select 1 from private.reader_pme_assignments x
      where x.pme_id = p_pme_id and x.reader_user_id = (select auth.uid())
    )
    when 'custom' then private.staff_has_permission('pme.read') and (
      (
        private.is_designated_admin_workflow_agent((select auth.uid()))
        and private.staff_has_permission('pme.authorization.manage')
        and exists (select 1 from public.pmes p where p.id = p_pme_id and p.archived_at is null)
      )
      or exists (
        select 1 from private.reader_pme_assignments x
        where x.pme_id = p_pme_id and x.reader_user_id = (select auth.uid())
      )
    )
    else false
  end
$$;
revoke all on function private.can_read_pme(bigint) from public, anon;
grant execute on function private.can_read_pme(bigint) to authenticated;

create or replace function private.guard_pme_document_workflow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.can_read_pme(new.pme_id) then
    raise exception using errcode = '42501', message = 'Le dossier PME n’est pas accessible à cet utilisateur.';
  end if;

  if tg_op = 'INSERT' then
    if not private.staff_has_permission('document.upload')
       or new.status not in ('MANQUANT', 'EN_ATTENTE_DE_VERIFICATION')
       or new.reviewed_by is not null then
      raise exception using errcode = '42501', message = 'Une pièce doit être téléversée en attente de vérification avant validation.';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if new.status in ('VALIDE', 'REJETE') then
      if not private.staff_has_permission('document.review')
         or new.reviewed_by is distinct from auth.uid() then
        raise exception using errcode = '42501', message = 'Seul un agent habilité peut valider ou rejeter cette pièce.';
      end if;
    elsif new.status in ('MANQUANT', 'EN_ATTENTE_DE_VERIFICATION') then
      if not private.staff_has_permission('document.upload')
         and not private.staff_has_permission('document.update') then
        raise exception using errcode = '42501', message = 'La permission de modifier cette pièce est requise.';
      end if;
      new.reviewed_by := null;
      new.rejection_reason := '';
    else
      raise exception using errcode = '22023', message = 'Statut de pièce justificative invalide.';
    end if;
  elsif new.reviewed_by is distinct from old.reviewed_by
        and (
          new.reviewed_by is distinct from auth.uid()
          or new.status not in ('VALIDE', 'REJETE')
          or not private.staff_has_permission('document.review')
        ) then
    raise exception using errcode = '42501', message = 'La trace de validation de la pièce est invalide.';
  end if;

  if new.status in ('VALIDE', 'REJETE') and new.reviewed_by is null then
    raise exception using errcode = '22023', message = 'La validation ou le rejet doit être attribué à un agent.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_pme_document_workflow() from public, anon, authenticated;
drop trigger if exists pme_documents_workflow_guard on public.pme_documents;
create trigger pme_documents_workflow_guard
  before insert or update on public.pme_documents
  for each row execute function private.guard_pme_document_workflow();

create or replace function private.guard_pme_administrative_workflow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  authorization_changed boolean;
begin
  if (
    new.dossier_status is distinct from old.dossier_status
    or new.dossier_observations is distinct from old.dossier_observations
  ) and not private.staff_has_permission('pme.dossier.manage') then
    raise exception using errcode = '42501', message = 'Seuls les agents responsables peuvent modifier le suivi administratif.';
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

  if authorization_changed
     and not private.staff_has_permission('pme.authorization.manage')
     and not (
       private.current_staff_role() = 'inspecteur'
       and private.staff_has_permission('inspection.create')
       and new.authorization_status is distinct from old.authorization_status
       and new.authorization_status in ('EN_ATTENTE_SIGNATURE', 'NON_CONFORME')
     )
     and not (
       auth.uid() is null
       and old.authorization_status = 'AUTORISE'
       and new.authorization_status = 'EXPIRE'
     ) then
    raise exception using errcode = '42501', message = 'Seuls les agents responsables ou l’inspecteur du dossier peuvent modifier cette situation.';
  end if;

  if old.authorization_status = 'EN_ETUDE_ADMINISTRATIVE'
     and new.authorization_status = 'EN_ATTENTE_INSPECTION' then
    if new.dossier_status not in ('DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT')
       or not exists (
         select 1 from public.pme_documents d
         where d.pme_id = new.id and d.is_required
       )
       or exists (
         select 1 from public.pme_documents d
         where d.pme_id = new.id
           and d.is_required
           and (
             d.status <> 'VALIDE'
             or d.storage_path is null
             or d.reviewed_by is null
           )
       ) then
      raise exception using errcode = '55000', message = 'L’étude exige un dossier complet et au moins une pièce obligatoire téléversée et validée par un agent habilité.';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function private.guard_pme_administrative_workflow() from public, anon, authenticated;
drop trigger if exists pmes_administrative_workflow_guard on public.pmes;
create trigger pmes_administrative_workflow_guard
  before update on public.pmes
  for each row execute function private.guard_pme_administrative_workflow();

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
  where p.id = p_pme_id
    and p.archived_at is null
    and private.can_read_pme(p.id)
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PME introuvable ou inaccessible.';
  end if;

  if p_new_status = 'EN_ATTENTE_INSPECTION' then
    if not private.staff_has_permission('pme.authorization.manage') then
      raise exception using errcode = '42501', message = 'La permission de gérer les autorisations est requise.';
    end if;
  elsif p_new_status in ('EN_ATTENTE_SIGNATURE', 'NON_CONFORME') then
    if not (
      private.staff_has_permission('pme.authorization.manage')
      or (
        private.current_staff_role() = 'inspecteur'
        and private.staff_has_permission('inspection.create')
      )
    ) then
      raise exception using errcode = '42501', message = 'La permission de valider la réalisation de l’inspection est requise.';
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

commit;
