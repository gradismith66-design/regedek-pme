begin;

create or replace function public.sync_offline_inspection_report(
  p_operation_id uuid,
  p_pme_id bigint,
  p_result text,
  p_observations text,
  p_inspection_date date,
  p_inspector_name text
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
  if v_actor is null
    or not private.can_access_inspections()
    or not private.can_read_pme(p_pme_id)
    or not private.staff_has_permission('inspection.create') then
    raise exception using errcode = '42501', message = 'Permission ou affectation d’inspection refusée.';
  end if;

  if p_operation_id is null
    or p_pme_id is null
    or p_result is null
    or p_result not in ('CONFORME', 'NON_CONFORME', 'REINSPECTION_REQUISE')
    or length(pg_catalog.btrim(coalesce(p_observations, ''))) = 0
    or length(pg_catalog.btrim(coalesce(p_inspector_name, ''))) = 0 then
    raise exception using errcode = '22023', message = 'Le compte rendu transmis est incomplet ou invalide.';
  end if;

  insert into public.pme_inspection_reports (
    client_operation_id,
    pme_id,
    result,
    observations,
    inspection_date,
    inspector_id,
    inspector_name
  )
  select
    p_operation_id,
    p_pme_id,
    p_result,
    pg_catalog.btrim(p_observations),
    coalesce(p_inspection_date, (now() at time zone 'Africa/Kinshasa')::date),
    v_actor,
    pg_catalog.btrim(p_inspector_name)
  where exists (
    select 1
    from public.pmes p
    where p.id = p_pme_id
      and p.authorization_status = 'EN_ATTENTE_INSPECTION'
      and p.archived_at is null
  )
  on conflict (client_operation_id) where client_operation_id is not null do nothing
  returning * into v_report;

  if v_report.id is null then
    select *
    into v_report
    from public.pme_inspection_reports r
    where r.client_operation_id = p_operation_id;

    if found then
      if v_report.inspector_id is distinct from v_actor
        or v_report.pme_id is distinct from p_pme_id
        or v_report.result is distinct from p_result
        or v_report.observations is distinct from pg_catalog.btrim(p_observations)
        or v_report.inspection_date is distinct from coalesce(p_inspection_date, v_report.inspection_date)
        or v_report.inspector_name is distinct from pg_catalog.btrim(p_inspector_name) then
        raise exception using errcode = '40001', message = 'Le brouillon a changé ou son identifiant a déjà été utilisé.';
      end if;
      return v_report;
    end if;

    raise exception using errcode = '40001', message = 'La PME n’existe plus, est archivée, n’est plus attribuée ou n’est plus en attente d’inspection.';
  end if;

  return v_report;
end;
$$;
revoke all on function public.sync_offline_inspection_report(uuid, bigint, text, text, date, text) from public, anon;
grant execute on function public.sync_offline_inspection_report(uuid, bigint, text, text, date, text) to authenticated;

create or replace function public.register_offline_inspection_attachment(
  p_operation_id uuid,
  p_report_id bigint,
  p_pme_id bigint,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_file_size bigint
)
returns public.pme_inspection_attachments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_attachment public.pme_inspection_attachments%rowtype;
begin
  if v_actor is null
    or not private.can_access_inspections()
    or not private.can_read_pme(p_pme_id)
    or not private.staff_has_permission('inspection.schedule') then
    raise exception using errcode = '42501', message = 'Permission ou affectation de pièce d’inspection refusée.';
  end if;

  if p_operation_id is null
    or p_report_id is null
    or p_pme_id is null
    or p_file_name is null
    or length(pg_catalog.btrim(p_file_name)) = 0
    or p_mime_type is null
    or p_mime_type not in ('image/jpeg', 'image/png', 'application/pdf')
    or p_file_size is null
    or p_file_size < 1
    or p_file_size > 10485760
    or p_storage_path is null
    or p_storage_path !~ (
      '^offline/' || v_actor::text || '/' || p_operation_id::text || '/[0-9a-f-]{36}$'
    ) then
    raise exception using errcode = '22023', message = 'La pièce jointe transmise est invalide.';
  end if;

  if not exists (
    select 1
    from public.pme_inspection_reports r
    where r.id = p_report_id
      and r.client_operation_id = p_operation_id
      and r.pme_id = p_pme_id
      and r.inspector_id = v_actor
  ) then
    raise exception using errcode = '42501', message = 'Le compte rendu ne correspond pas à cette opération.';
  end if;

  select *
  into v_attachment
  from public.pme_inspection_attachments a
  where a.storage_path = p_storage_path;

  if found then
    if v_attachment.report_id is distinct from p_report_id
      or v_attachment.pme_id is distinct from p_pme_id
      or v_attachment.uploaded_by is distinct from v_actor
      or v_attachment.file_name is distinct from p_file_name
      or v_attachment.mime_type is distinct from p_mime_type
      or v_attachment.file_size is distinct from p_file_size
      or not v_attachment.is_active then
      raise exception using errcode = '40001', message = 'Le chemin de fichier est déjà lié à une autre pièce.';
    end if;
    return v_attachment;
  end if;

  if not private.can_upload_inspection_path(p_storage_path) then
    raise exception using errcode = '42501', message = 'Le chemin Storage ne correspond pas à une inspection attribuée.';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'pme-inspection-files'
      and o.name = p_storage_path
      and o.metadata ->> 'mimetype' = p_mime_type
      and coalesce((o.metadata ->> 'size')::bigint, -1) = p_file_size
  ) then
    raise exception using errcode = 'P0002', message = 'Le fichier doit être téléversé et ses métadonnées vérifiées avant son enregistrement.';
  end if;

  insert into public.pme_inspection_attachments (
    pme_id,
    report_id,
    storage_path,
    file_name,
    mime_type,
    file_size,
    uploaded_by
  )
  values (
    p_pme_id,
    p_report_id,
    p_storage_path,
    pg_catalog.btrim(p_file_name),
    p_mime_type,
    p_file_size,
    v_actor
  )
  on conflict (storage_path) do nothing
  returning * into v_attachment;

  if v_attachment.id is null then
    select *
    into v_attachment
    from public.pme_inspection_attachments a
    where a.storage_path = p_storage_path;

    if not found
      or v_attachment.report_id is distinct from p_report_id
      or v_attachment.pme_id is distinct from p_pme_id
      or v_attachment.uploaded_by is distinct from v_actor
      or v_attachment.file_name is distinct from p_file_name
      or v_attachment.mime_type is distinct from p_mime_type
      or v_attachment.file_size is distinct from p_file_size
      or not v_attachment.is_active then
      raise exception using errcode = '40001', message = 'Conflit lors de l’enregistrement de la pièce jointe.';
    end if;
  end if;

  return v_attachment;
end;
$$;
revoke all on function public.register_offline_inspection_attachment(uuid, bigint, bigint, text, text, text, bigint) from public, anon;
grant execute on function public.register_offline_inspection_attachment(uuid, bigint, bigint, text, text, text, bigint) to authenticated;

commit;
