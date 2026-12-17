begin;

create or replace function private.try_auto_advance_verified_pme(p_pme_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pme public.pmes%rowtype;
begin
  if auth.uid() is null
     or not private.staff_has_permission('pme.authorization.manage') then
    return;
  end if;

  select * into v_pme
  from public.pmes p
  where p.id = p_pme_id
    and p.archived_at is null
  for update;
  if not found
     or v_pme.authorization_status <> 'EN_ETUDE_ADMINISTRATIVE'
     or v_pme.dossier_status not in ('DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT')
     or not exists (
       select 1
       from public.pme_documents d
       where d.pme_id = p_pme_id
         and d.is_required
     )
     or exists (
       select 1
       from public.pme_documents d
       where d.pme_id = p_pme_id
         and d.is_required
         and (
           d.status <> 'VALIDE'
           or d.storage_path is null
           or d.reviewed_by is null
         )
     ) then
    return;
  end if;

  update public.pmes
  set dossier_status = 'VALIDE_ADMINISTRATIVEMENT',
      authorization_status = 'EN_ATTENTE_INSPECTION',
      authorization_change_reason = 'Étude administrative validée automatiquement après vérification de toutes les pièces obligatoires.'
  where id = p_pme_id
    and authorization_status = 'EN_ETUDE_ADMINISTRATIVE';
end;
$$;
revoke all on function private.try_auto_advance_verified_pme(bigint) from public, anon, authenticated;

create or replace function private.auto_advance_pme_after_document_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.try_auto_advance_verified_pme(new.pme_id);
  return null;
end;
$$;
revoke all on function private.auto_advance_pme_after_document_review() from public, anon, authenticated;

drop trigger if exists pme_documents_auto_advance_admin_review on public.pme_documents;
create trigger pme_documents_auto_advance_admin_review
  after insert or update on public.pme_documents
  for each row execute function private.auto_advance_pme_after_document_review();

create or replace function private.auto_advance_pme_after_dossier_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.try_auto_advance_verified_pme(new.id);
  return null;
end;
$$;
revoke all on function private.auto_advance_pme_after_dossier_review() from public, anon, authenticated;

drop trigger if exists pmes_auto_advance_admin_review on public.pmes;
create trigger pmes_auto_advance_admin_review
  after update of dossier_status on public.pmes
  for each row
  when (
    new.dossier_status is distinct from old.dossier_status
    and new.dossier_status in ('DOSSIER_COMPLET', 'VALIDE_ADMINISTRATIVEMENT')
  )
  execute function private.auto_advance_pme_after_dossier_review();

notify pgrst, 'reload schema';
commit;
