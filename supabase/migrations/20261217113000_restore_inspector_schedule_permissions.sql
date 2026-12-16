begin;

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

notify pgrst, 'reload schema';
commit;
