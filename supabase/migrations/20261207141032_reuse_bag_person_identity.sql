begin;
create unique index if not exists bag_people_identity_reference_uidx
  on public.bag_people (lower(trim(identity_reference))) where trim(identity_reference) <> '';
create unique index if not exists bag_people_phone_uidx
  on public.bag_people (trim(phone)) where trim(phone) <> '' and trim(identity_reference) = '';

create or replace function public.create_bag_order(
  p_reference text, p_person_name text, p_identity_reference text, p_phone text,
  p_quantity integer, p_unit_price numeric, p_total_amount numeric,
  p_paid_amount numeric, p_purchased_on date, p_paid_on date,
  p_expected_pickup_on date, p_observations text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_person_id uuid; v_order_id uuid; v_identity text; v_phone text;
begin
  if not private.staff_has_permission('purchase.create') then raise exception 'Permission refusée'; end if;
  v_identity := trim(coalesce(p_identity_reference, ''));
  v_phone := trim(coalesce(p_phone, ''));
  if length(trim(coalesce(p_person_name, ''))) = 0 or length(trim(coalesce(p_reference, ''))) = 0 then raise exception 'Nom et référence obligatoires'; end if;
  if p_quantity is null or p_quantity <= 0 or p_purchased_on is null or p_total_amount is null or p_total_amount < 0 then raise exception 'Données d’achat invalides'; end if;
  if p_paid_amount is null or p_paid_amount < 0 or p_paid_amount > p_total_amount then raise exception 'Montant payé invalide'; end if;
  if p_paid_amount > 0 and p_paid_on is null then raise exception 'Date de paiement obligatoire'; end if;
  if v_identity <> '' then
    select id into v_person_id from public.bag_people where lower(trim(identity_reference)) = lower(v_identity) for update;
  elsif v_phone <> '' then
    select id into v_person_id from public.bag_people where trim(phone) = v_phone and trim(identity_reference) = '' for update;
  end if;
  if v_person_id is null then
    insert into public.bag_people(full_name, identity_reference, phone, created_by)
    values (trim(p_person_name), v_identity, v_phone, (select auth.uid()))
    returning id into v_person_id;
  end if;
  insert into public.bag_orders(reference, person_id, quantity, unit_price, total_amount, purchased_on, expected_pickup_on, observations, created_by)
  values (trim(p_reference), v_person_id, p_quantity, p_unit_price, p_total_amount, p_purchased_on, p_expected_pickup_on, coalesce(p_observations, ''), (select auth.uid()))
  returning id into v_order_id;
  if p_paid_amount > 0 then
    insert into public.bag_payments(order_id, amount, paid_on, reference, created_by)
    values (v_order_id, p_paid_amount, p_paid_on, trim(p_reference), (select auth.uid()));
  end if;
  return v_order_id;
end;
$$;
revoke all on function public.create_bag_order(text,text,text,text,integer,numeric,numeric,numeric,date,date,date,text) from public, anon;
grant execute on function public.create_bag_order(text,text,text,text,integer,numeric,numeric,numeric,date,date,date,text) to authenticated;
commit;
