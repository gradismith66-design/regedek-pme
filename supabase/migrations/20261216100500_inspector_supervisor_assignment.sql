begin;

insert into private.staff_permission_catalog(permission, label) values
  ('inspection.schedule.assign', 'Affecter les rendez-vous aux inspecteurs')
on conflict (permission) do update set label = excluded.label;

do $$
declare
  missing_emails text;
begin
  if not exists (
    select 1
    from public.staff_profiles s
    join auth.users u on u.id = s.user_id
    where s.role = 'inspecteur'
      and lower(u.email) = 'moyelac@gmail.com'
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
  ) then
    raise exception 'Le compte inspecteur moyelac@gmail.com doit exister et être actif avant de lui attribuer la supervision.';
  end if;

  select string_agg(requested.email, ', ')
  into missing_emails
  from (values
    ('iyelimambe@gmail.com'),
    ('christianlokofo@gmail.com'),
    ('bembodieudonne01@gmail.com')
  ) as requested(email)
  where not exists (
    select 1
    from auth.users u
    where lower(u.email) = requested.email
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
  );
  if missing_emails is not null then
    raise notice 'Inspecteurs non encore provisionnés dans Supabase Auth (ils pourront être ajoutés après leur invitation) : %', missing_emails;
  end if;
end
$$;

insert into public.staff_profiles(user_id, role)
select u.id, 'inspecteur'
from auth.users u
where lower(u.email) in (
  'iyelimambe@gmail.com',
  'christianlokofo@gmail.com',
  'bembodieudonne01@gmail.com'
)
on conflict (user_id) do update set role = excluded.role;

insert into private.staff_permission_grants(user_id, permission, granted_by)
select s.user_id, 'inspection.schedule.assign', null
from public.staff_profiles s
join auth.users u on u.id = s.user_id
where s.role = 'inspecteur'
  and lower(u.email) = 'moyelac@gmail.com'
  and u.deleted_at is null
  and (u.banned_until is null or u.banned_until <= now())
on conflict (user_id, permission) do nothing;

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

create or replace function private.can_write_inspection(p_pme_id bigint, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_staff_role() in ('admin', 'supervisor', 'agent', 'inspecteur', 'custom')
    and (
      private.staff_has_permission(p_permission)
      or (
        p_permission = 'inspection.schedule'
        and private.current_staff_role() = 'inspecteur'
        and (
          private.staff_has_permission('inspection.attachments.manage')
          or private.staff_has_permission('inspection.schedule.assign')
        )
      )
    )
    and (
      private.current_staff_role() in ('admin', 'supervisor')
      or private.can_read_pme(p_pme_id)
    )
$$;
revoke all on function private.can_write_inspection(bigint, text) from public, anon;
grant execute on function private.can_write_inspection(bigint, text) to authenticated;

drop function if exists public.list_inspection_agents();
create function public.list_inspection_agents()
returns table (user_id uuid, email text, role text, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.user_id,
    u.email::text,
    s.role,
    case lower(u.email)
      when 'iyelimambe@gmail.com' then 'IYELI MAMBE JUNOIR'
      when 'christianlokofo@gmail.com' then 'EFEKA LOKOFO CHRISTIAN'
      when 'bembodieudonne01@gmail.com' then 'BEMBO NDONGO DIEUDONNER'
      else coalesce(
        nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'full_name'), ''),
        nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'name'), ''),
        u.email
      )
    end::text as display_name
  from public.staff_profiles s
  join auth.users u on u.id = s.user_id
  where u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
    and (
      (
        private.current_staff_role() = 'inspecteur'
        and private.staff_has_permission('inspection.schedule.assign')
        and s.role = 'inspecteur'
      )
      or (
        private.current_staff_role() <> 'inspecteur'
        and private.staff_has_permission('inspection.schedule')
        and s.role in ('admin', 'agent', 'inspecteur')
      )
    )
  order by
    case s.role when 'inspecteur' then 0 when 'agent' then 1 else 2 end,
    lower(case lower(u.email)
      when 'iyelimambe@gmail.com' then 'IYELI MAMBE JUNOIR'
      when 'christianlokofo@gmail.com' then 'EFEKA LOKOFO CHRISTIAN'
      when 'bembodieudonne01@gmail.com' then 'BEMBO NDONGO DIEUDONNER'
      else coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', u.email)
    end)
$$;
revoke all on function public.list_inspection_agents() from public, anon;
grant execute on function public.list_inspection_agents() to authenticated;

drop policy if exists "Staff schedule inspections" on public.pme_inspection_appointments;
drop policy if exists "Authorized staff schedule inspections" on public.pme_inspection_appointments;
create policy "Authorized staff schedule inspections"
  on public.pme_inspection_appointments for insert to authenticated
  with check (
    (
      private.staff_has_permission('inspection.schedule')
      or (
        private.current_staff_role() = 'inspecteur'
        and private.staff_has_permission('inspection.schedule.assign')
      )
    )
    and private.can_write_inspection(pme_id, 'inspection.schedule')
    and created_by = (select auth.uid())
    and updated_by = (select auth.uid())
    and (
      private.current_staff_role() <> 'inspecteur'
      or (
        private.is_active_pending_inspection(pme_id)
        and (
          (
            private.staff_has_permission('inspection.schedule.assign')
            and exists (
              select 1
              from public.staff_profiles target
              where target.user_id = inspector_id
                and target.role = 'inspecteur'
            )
          )
          or inspector_id = (select auth.uid())
        )
      )
    )
  );

notify pgrst, 'reload schema';
commit;
