begin;
create or replace function private.validate_bag_payment_balance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_total numeric(14,2); v_paid numeric(14,2);
begin
  if (select auth.uid()) is null then raise exception 'Session authentifiée requise'; end if;
  select total_amount into v_total from public.bag_orders where id = new.order_id for update;
  if v_total is null then raise exception 'Achat introuvable'; end if;
  select coalesce(sum(amount), 0) into v_paid from public.bag_payments where order_id = new.order_id and (tg_op = 'INSERT' or id <> new.id);
  if v_paid + new.amount > v_total then raise exception 'Le paiement dépasse le reste à payer'; end if;
  return new;
end;
$$;
revoke all on function private.validate_bag_payment_balance() from public, anon, authenticated;
drop trigger if exists bag_payment_balance_guard on public.bag_payments;
create trigger bag_payment_balance_guard before insert or update on public.bag_payments for each row execute function private.validate_bag_payment_balance();

create or replace function private.validate_bag_pickup_balance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_quantity integer; v_picked integer;
begin
  if (select auth.uid()) is null then raise exception 'Session authentifiée requise'; end if;
  select quantity into v_quantity from public.bag_orders where id = new.order_id for update;
  if v_quantity is null then raise exception 'Achat introuvable'; end if;
  select coalesce(sum(quantity), 0)::integer into v_picked from public.bag_pickups where order_id = new.order_id and (tg_op = 'INSERT' or id <> new.id);
  if v_picked + new.quantity > v_quantity then raise exception 'La récupération dépasse le solde disponible'; end if;
  return new;
end;
$$;
revoke all on function private.validate_bag_pickup_balance() from public, anon, authenticated;
drop trigger if exists bag_pickup_balance_guard on public.bag_pickups;
create trigger bag_pickup_balance_guard before insert or update on public.bag_pickups for each row execute function private.validate_bag_pickup_balance();

create or replace function private.validate_bag_order_balances()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_paid numeric(14,2); v_picked integer;
begin
  if (select auth.uid()) is null then raise exception 'Session authentifiée requise'; end if;
  select coalesce(sum(amount), 0) into v_paid from public.bag_payments where order_id = new.id;
  select coalesce(sum(quantity), 0)::integer into v_picked from public.bag_pickups where order_id = new.id;
  if v_paid > new.total_amount then raise exception 'Le montant payé dépasse le nouveau total de l’achat'; end if;
  if v_picked > new.quantity then raise exception 'La quantité achetée est inférieure aux sacs déjà récupérés'; end if;
  return new;
end;
$$;
revoke all on function private.validate_bag_order_balances() from public, anon, authenticated;
drop trigger if exists bag_order_balance_guard on public.bag_orders;
create trigger bag_order_balance_guard before update on public.bag_orders for each row execute function private.validate_bag_order_balances();
commit;
