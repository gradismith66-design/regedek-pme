begin;

insert into private.staff_permission_grants(user_id, permission, granted_by)
select s.user_id, 'pme.update', (select auth.uid())
from public.staff_profiles s
join auth.users u on u.id = s.user_id
where s.role in ('agent', 'custom')
  and lower(u.email) in (
    'papyfataki500@gmail.com',
    'franckbienvenulubaki@gmail.com',
    'adolphesese4@gmail.com'
  )
on conflict (user_id, permission) do nothing;

notify pgrst, 'reload schema';
commit;
