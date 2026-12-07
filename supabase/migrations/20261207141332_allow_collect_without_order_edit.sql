begin;
create or replace function public.record_bag_pickup(p_order_id uuid, p_quantity integer, p_picked_up_on date, p_observations text default '')
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  v_order_quantity integer;
  v_already_picked integer;
  v_pickup_id uuid;
begin
  if not private.staff_has_permission('purchase.read') or not private.staff_has_permission('purchase.create') then raise exception 'Permission refusée'; end if;
  if p_quantity is null or p_quantity <= 0 or p_picked_up_on is null then raise exception 'Quantité et date de récupération obligatoires'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text, 0));
  select o.quantity into v_order_quantity from public.bag_orders o where o.id = p_order_id;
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
