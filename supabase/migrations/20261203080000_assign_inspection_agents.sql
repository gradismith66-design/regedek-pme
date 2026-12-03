begin;

do $$
declare
  missing_emails text;
begin
  select string_agg(target.email, ', ')
  into missing_emails
  from unnest(array[
    'bembodieudonne01@gmail.com',
    'moyelac@gmail.com'
  ]) as target(email)
  where not exists (
    select 1
    from auth.users u
    where lower(u.email) = target.email
  );

  if missing_emails is not null then
    raise exception 'Comptes Auth introuvables pour l’attribution des agents d’inspection : %', missing_emails;
  end if;
end;
$$;

insert into public.staff_profiles (user_id, role)
select u.id, 'agent'
from auth.users u
where lower(u.email) in (
  'bembodieudonne01@gmail.com',
  'moyelac@gmail.com'
)
on conflict (user_id) do update
set role = excluded.role;

commit;
