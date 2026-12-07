begin;

create table if not exists public.bag_people (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) > 0),
  identity_reference text not null default '',
  phone text not null default '',
  observations text not null default '',
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bag_orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  person_id uuid not null references public.bag_people(id),
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) check (unit_price is null or unit_price >= 0),
  total_amount numeric(14,2) not null check (total_amount >= 0),
  purchased_on date not null,
  expected_pickup_on date,
  observations text not null default '',
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bag_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.bag_orders(id),
  amount numeric(14,2) not null check (amount > 0),
  paid_on date not null,
  reference text not null default '',
  observations text not null default '',
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.bag_pickups (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.bag_orders(id),
  quantity integer not null check (quantity > 0),
  picked_up_on date not null,
  observations text not null default '',
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.bag_operation_audit (
  id bigint generated always as identity primary key,
  table_name text not null,
  record_id uuid not null,
  actor_id uuid not null default auth.uid() references auth.users(id),
  changed_at timestamptz not null default now(),
  old_values jsonb not null,
  new_values jsonb not null
);

create index if not exists bag_orders_person_date_idx on public.bag_orders(person_id, purchased_on desc);
create index if not exists bag_payments_order_date_idx on public.bag_payments(order_id, paid_on desc);
create index if not exists bag_pickups_order_date_idx on public.bag_pickups(order_id, picked_up_on desc);
create index if not exists bag_audit_record_time_idx on public.bag_operation_audit(table_name, record_id, changed_at desc);

alter table public.bag_people enable row level security;
alter table public.bag_orders enable row level security;
alter table public.bag_payments enable row level security;
alter table public.bag_pickups enable row level security;
alter table public.bag_operation_audit enable row level security;

drop policy if exists "Bag sales read people" on public.bag_people;
create policy "Bag sales read people" on public.bag_people for select to authenticated using (private.staff_has_permission('purchase.read'));
drop policy if exists "Bag sales create people" on public.bag_people;
create policy "Bag sales create people" on public.bag_people for insert to authenticated with check (private.staff_has_permission('purchase.create') and created_by = (select auth.uid()));
drop policy if exists "Bag sales update people" on public.bag_people;
create policy "Bag sales update people" on public.bag_people for update to authenticated using (private.staff_has_permission('purchase.update')) with check (private.staff_has_permission('purchase.update'));

drop policy if exists "Bag sales read orders" on public.bag_orders;
create policy "Bag sales read orders" on public.bag_orders for select to authenticated using (private.staff_has_permission('purchase.read'));
drop policy if exists "Bag sales create orders" on public.bag_orders;
create policy "Bag sales create orders" on public.bag_orders for insert to authenticated with check (private.staff_has_permission('purchase.create') and created_by = (select auth.uid()));
drop policy if exists "Bag sales update orders" on public.bag_orders;
create policy "Bag sales update orders" on public.bag_orders for update to authenticated using (private.staff_has_permission('purchase.update')) with check (private.staff_has_permission('purchase.update'));

drop policy if exists "Bag sales read payments" on public.bag_payments;
create policy "Bag sales read payments" on public.bag_payments for select to authenticated using (private.staff_has_permission('purchase.read'));
drop policy if exists "Bag sales create payments" on public.bag_payments;
create policy "Bag sales create payments" on public.bag_payments for insert to authenticated with check (private.staff_has_permission('purchase.create') and created_by = (select auth.uid()));

drop policy if exists "Bag sales read pickups" on public.bag_pickups;
create policy "Bag sales read pickups" on public.bag_pickups for select to authenticated using (private.staff_has_permission('purchase.read'));
drop policy if exists "Bag sales create pickups" on public.bag_pickups;
create policy "Bag sales create pickups" on public.bag_pickups for insert to authenticated with check (private.staff_has_permission('purchase.create') and created_by = (select auth.uid()));

drop policy if exists "Bag sales read audit" on public.bag_operation_audit;
create policy "Bag sales read audit" on public.bag_operation_audit for select to authenticated using (private.staff_has_permission('purchase.read'));
revoke insert, update, delete on public.bag_operation_audit from anon, authenticated;
grant select on public.bag_operation_audit to authenticated;
grant select, insert, update on public.bag_people, public.bag_orders to authenticated;
grant select, insert on public.bag_payments, public.bag_pickups to authenticated;
grant usage, select on sequence public.bag_operation_audit_id_seq to authenticated;

create or replace function private.audit_bag_operation_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Session authentifiée requise'; end if;
  insert into public.bag_operation_audit(table_name, record_id, actor_id, old_values, new_values)
  values (tg_table_name, old.id, (select auth.uid()), to_jsonb(old), to_jsonb(new));
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.audit_bag_operation_update() from public, anon, authenticated;

drop trigger if exists bag_people_audit_update on public.bag_people;
create trigger bag_people_audit_update before update on public.bag_people for each row execute function private.audit_bag_operation_update();
drop trigger if exists bag_orders_audit_update on public.bag_orders;
create trigger bag_orders_audit_update before update on public.bag_orders for each row execute function private.audit_bag_operation_update();

create or replace function public.record_bag_pickup(p_order_id uuid, p_quantity integer, p_picked_up_on date, p_observations text default '')
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  v_order_quantity integer;
  v_already_picked integer;
  v_pickup_id uuid;
begin
  if not private.staff_has_permission('purchase.create') then raise exception 'Permission refusée'; end if;
  if p_quantity is null or p_quantity <= 0 or p_picked_up_on is null then raise exception 'Quantité et date de récupération obligatoires'; end if;
  select o.quantity into v_order_quantity from public.bag_orders o where o.id = p_order_id for update;
  if v_order_quantity is null then raise exception 'Achat introuvable'; end if;
  select coalesce(sum(p.quantity), 0)::integer into v_already_picked from public.bag_pickups p where p.order_id = p_order_id;
  if p_quantity > v_order_quantity - v_already_picked then raise exception 'La quantité demandée dépasse le solde restant'; end if;
  insert into public.bag_pickups(order_id, quantity, picked_up_on, observations, created_by)
  values (p_order_id, p_quantity, p_picked_up_on, coalesce(p_observations, ''), (select auth.uid()))
  returning id into v_pickup_id;
  return v_pickup_id;
end;
$$;
revoke all on function public.record_bag_pickup(uuid, integer, date, text) from public, anon;
grant execute on function public.record_bag_pickup(uuid, integer, date, text) to authenticated;

commit;
