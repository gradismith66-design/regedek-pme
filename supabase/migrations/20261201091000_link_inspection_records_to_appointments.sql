begin;

create unique index if not exists pme_inspection_appointments_id_pme_uidx
  on public.pme_inspection_appointments(id, pme_id);

alter table public.pme_inspection_reports
  add column if not exists appointment_id bigint;
alter table public.pme_inspection_reports
  drop constraint if exists pme_inspection_reports_appointment_scope_fkey;
alter table public.pme_inspection_reports
  add constraint pme_inspection_reports_appointment_scope_fkey
  foreign key (appointment_id, pme_id)
  references public.pme_inspection_appointments(id, pme_id)
  on delete restrict;

alter table public.pme_physical_inspection_documents
  add column if not exists appointment_id bigint;
alter table public.pme_physical_inspection_documents
  drop constraint if exists pme_physical_inspection_documents_appointment_scope_fkey;
alter table public.pme_physical_inspection_documents
  add constraint pme_physical_inspection_documents_appointment_scope_fkey
  foreign key (appointment_id, pme_id)
  references public.pme_inspection_appointments(id, pme_id)
  on delete restrict;

create or replace function private.can_read_inspection(
  p_pme_id bigint,
  p_inspector_id uuid,
  p_appointment_id bigint default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case private.current_staff_role()
    when 'supervisor' then true
    when 'admin' then private.staff_has_permission('inspection.read')
    when 'agent' then private.staff_has_permission('inspection.read') and (
      p_inspector_id = (select auth.uid())
      or (
        p_appointment_id is not null
        and exists (
          select 1
          from public.pme_inspection_appointments a
          where a.id = p_appointment_id
            and a.pme_id = p_pme_id
            and a.inspector_id = (select auth.uid())
        )
      )
    )
    when 'reader' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
    when 'custom' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
    else false
  end
$$;
revoke all on function private.can_read_inspection(bigint, uuid, bigint) from public, anon;
grant execute on function private.can_read_inspection(bigint, uuid, bigint) to authenticated;

create or replace function private.can_read_inspection_attachment(
  p_pme_id bigint,
  p_appointment_id bigint,
  p_report_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.current_staff_role() = 'supervisor' then true
    when p_appointment_id is not null then exists (
      select 1
      from public.pme_inspection_appointments a
      where a.id = p_appointment_id
        and a.pme_id = p_pme_id
        and private.can_read_inspection(a.pme_id, a.inspector_id, a.id)
    )
    when p_report_id is not null then exists (
      select 1
      from public.pme_inspection_reports r
      where r.id = p_report_id
        and r.pme_id = p_pme_id
        and private.can_read_inspection(r.pme_id, r.inspector_id, r.appointment_id)
    )
    else false
  end
$$;
revoke all on function private.can_read_inspection_attachment(bigint, bigint, bigint) from public, anon;
grant execute on function private.can_read_inspection_attachment(bigint, bigint, bigint) to authenticated;

create or replace function private.can_read_physical_inspection_document(
  p_pme_id bigint,
  p_appointment_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case private.current_staff_role()
    when 'supervisor' then true
    when 'admin' then private.staff_has_permission('inspection.read')
    when 'agent' then private.staff_has_permission('inspection.read')
      and p_appointment_id is not null
      and exists (
        select 1
        from public.pme_inspection_appointments a
        where a.id = p_appointment_id
          and a.pme_id = p_pme_id
          and a.inspector_id = (select auth.uid())
      )
    when 'reader' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
    when 'custom' then private.staff_has_permission('inspection.read')
      and private.can_read_pme(p_pme_id)
    else false
  end
$$;
revoke all on function private.can_read_physical_inspection_document(bigint, bigint) from public, anon;
grant execute on function private.can_read_physical_inspection_document(bigint, bigint) to authenticated;

create or replace function private.inspection_file_has_active_attachment(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.pme_inspection_attachments a
    where a.storage_path = p_path
      and a.is_active
  )
$$;
revoke all on function private.inspection_file_has_active_attachment(text) from public, anon;
grant execute on function private.inspection_file_has_active_attachment(text) to authenticated;

create or replace function private.audit_pme_physical_inspection_document()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or private.current_staff_role() is null then
    raise exception 'Une session authentifiée et un compte actif sont requis.';
  end if;

  if tg_op = 'INSERT' then
    if new.appointment_id is not null and not exists (
      select 1
      from public.pme_inspection_appointments a
      where a.id = new.appointment_id and a.pme_id = new.pme_id
    ) then
      raise exception 'Le rendez-vous doit appartenir à la PME du document physique.';
    end if;
    if private.current_staff_role() = 'agent'
      and (
        new.appointment_id is null
        or not exists (
          select 1
          from public.pme_inspection_appointments a
          where a.id = new.appointment_id
            and a.pme_id = new.pme_id
            and a.inspector_id = (select auth.uid())
        )
      ) then
      raise exception 'Un Agent doit lier le document à un rendez-vous qui lui est attribué.';
    end if;
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    new.checked_by := case when new.status = 'ATTENDU' then null else auth.uid() end;
  else
    if new.pme_id is distinct from old.pme_id
      or new.appointment_id is distinct from old.appointment_id then
      raise exception 'Un document physique ne peut pas être déplacé vers une autre PME ou inspection.';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
    new.updated_by := auth.uid();
    if new.status is distinct from old.status or new.checked_at is distinct from old.checked_at then
      new.checked_by := case when new.status = 'ATTENDU' then null else auth.uid() end;
    end if;
  end if;

  if tg_when = 'AFTER' and tg_op = 'UPDATE' then
    insert into public.pme_physical_inspection_document_history(
      document_id, pme_id, action, before_data, after_data, actor_id
    ) values (
      new.id, new.pme_id, 'MODIFICATION', to_jsonb(old), to_jsonb(new), auth.uid()
    );
  elsif tg_when = 'AFTER' then
    insert into public.pme_physical_inspection_document_history(
      document_id, pme_id, action, after_data, actor_id
    ) values (new.id, new.pme_id, 'AJOUT', to_jsonb(new), auth.uid());
  end if;
  return new;
end;
$$;
revoke all on function private.audit_pme_physical_inspection_document() from public, anon, authenticated;

drop policy if exists "Scoped staff read inspection reports" on public.pme_inspection_reports;
create policy "Scoped staff read inspection reports"
  on public.pme_inspection_reports for select to authenticated
  using (private.can_read_inspection(pme_id, inspector_id, appointment_id));

drop policy if exists "Authorized staff report assigned inspections" on public.pme_inspection_reports;
create policy "Authorized staff report assigned inspections"
  on public.pme_inspection_reports for insert to authenticated
  with check (
    private.can_write_inspection(pme_id, 'inspection.create')
    and inspector_id = (select auth.uid())
    and length(trim(inspector_name)) > 0
    and (
      private.current_staff_role() <> 'agent'
      or (
        appointment_id is not null
        and exists (
          select 1
          from public.pme_inspection_appointments a
          where a.id = public.pme_inspection_reports.appointment_id
            and a.pme_id = public.pme_inspection_reports.pme_id
            and a.inspector_id = (select auth.uid())
        )
      )
    )
    and exists (
      select 1 from public.pmes p
      where p.id = pme_id
        and p.archived_at is null
        and p.authorization_status = 'EN_ATTENTE_INSPECTION'
    )
  );

drop policy if exists "Scoped staff read physical inspection documents" on public.pme_physical_inspection_documents;
create policy "Scoped staff read physical inspection documents"
  on public.pme_physical_inspection_documents for select to authenticated
  using (private.can_read_physical_inspection_document(pme_id, appointment_id));

drop policy if exists "Scoped staff read physical inspection document history" on public.pme_physical_inspection_document_history;
create policy "Scoped staff read physical inspection document history"
  on public.pme_physical_inspection_document_history for select to authenticated
  using (exists (
    select 1
    from public.pme_physical_inspection_documents d
    where d.id = document_id
      and d.pme_id = public.pme_physical_inspection_document_history.pme_id
      and private.can_read_physical_inspection_document(d.pme_id, d.appointment_id)
  ));

drop policy if exists "Authorized staff add physical inspection documents" on public.pme_physical_inspection_documents;
create policy "Authorized staff add physical inspection documents"
  on public.pme_physical_inspection_documents for insert to authenticated
  with check (
    private.can_write_inspection(pme_id, 'inspection.documents.manage')
    and created_by = (select auth.uid())
    and updated_by = (select auth.uid())
    and (
      private.current_staff_role() <> 'agent'
      or (
        appointment_id is not null
        and exists (
          select 1
          from public.pme_inspection_appointments a
          where a.id = appointment_id
            and a.pme_id = public.pme_physical_inspection_documents.pme_id
            and a.inspector_id = (select auth.uid())
        )
      )
    )
  );

drop policy if exists "Authorized staff update physical inspection documents" on public.pme_physical_inspection_documents;
create policy "Authorized staff update physical inspection documents"
  on public.pme_physical_inspection_documents for update to authenticated
  using (
    private.can_write_inspection(pme_id, 'inspection.documents.manage')
    and (
      private.current_staff_role() <> 'agent'
      or (
        appointment_id is not null
        and exists (
          select 1
          from public.pme_inspection_appointments a
          where a.id = appointment_id
            and a.pme_id = public.pme_physical_inspection_documents.pme_id
            and a.inspector_id = (select auth.uid())
        )
      )
    )
  )
  with check (
    private.can_write_inspection(pme_id, 'inspection.documents.manage')
    and (
      private.current_staff_role() <> 'agent'
      or (
        appointment_id is not null
        and exists (
          select 1
          from public.pme_inspection_appointments a
          where a.id = appointment_id
            and a.pme_id = public.pme_physical_inspection_documents.pme_id
            and a.inspector_id = (select auth.uid())
        )
      )
    )
    and updated_by = (select auth.uid())
  );

drop policy if exists "Authorized staff remove inspection files" on storage.objects;
create policy "Authorized staff remove inspection files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'pme-inspection-files'
    and private.can_upload_inspection_path(name)
    and not private.inspection_file_has_active_attachment(name)
  );

drop function if exists public.sync_offline_inspection_report(uuid, bigint, text, text, date, text);
create function public.sync_offline_inspection_report(
  p_operation_id uuid,
  p_pme_id bigint,
  p_result text,
  p_observations text,
  p_inspection_date date,
  p_inspector_name text,
  p_appointment_id bigint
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

  if private.current_staff_role() = 'agent'
    and (
      p_appointment_id is null
      or not exists (
        select 1
        from public.pme_inspection_appointments a
        where a.id = p_appointment_id
          and a.pme_id = p_pme_id
          and a.inspector_id = v_actor
      )
    ) then
    raise exception using errcode = '42501', message = 'Le rendez-vous ne vous est pas attribué ou n’appartient pas à cette PME.';
  end if;

  insert into public.pme_inspection_reports (
    client_operation_id,
    appointment_id,
    pme_id,
    result,
    observations,
    inspection_date,
    inspector_id,
    inspector_name
  )
  select
    p_operation_id,
    p_appointment_id,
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
    select * into v_report
    from public.pme_inspection_reports r
    where r.client_operation_id = p_operation_id;

    if found then
      if v_report.inspector_id is distinct from v_actor
        or v_report.pme_id is distinct from p_pme_id
        or v_report.appointment_id is distinct from p_appointment_id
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
revoke all on function public.sync_offline_inspection_report(uuid, bigint, text, text, date, text, bigint) from public, anon;
grant execute on function public.sync_offline_inspection_report(uuid, bigint, text, text, date, text, bigint) to authenticated;

commit;
