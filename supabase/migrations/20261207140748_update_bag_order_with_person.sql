begin;
create or replace function public.update_bag_order(
  p_order_id uuid, p_person_id uuid, p_reference text, p_person_name text,
  p_identity_reference text, p_phone text, p_quantity integer, p_unit_price numeric,
  p_total_amount numeric, p_purchased_on date, p_expected_pickup_on date, p_observations text
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not private.staff_has_permission('purchase.update') then raise exception 'Permission refusée'; end if;
  if p_order_id is null or p_person_id is null or length(trim(coalesce(p_reference, ''))) = 0 or length(trim(coalesce(p_person_name, ''))) = 0 then raise exception 'Référence, achat et personne obligatoires'; end if;
  if p_quantity is null or p_quantity <= 0 or p_total_amount is null or p_total_amount < 0 or p_purchased_on is null then raise exception 'Données d’achat invalides'; end if;
  update public.bag_people set full_name = trim(p_person_name), identity_reference = coalesce(p_identity_reference, ''), phone = coalesce(p_phone, '') where id = p_person_id;
  if not found then raise exception 'Personne introuvable'; end if;
  update public.bag_orders set reference = trim(p_reference), quantity = p_quantity, unit_price = p_unit_price,
    total_amount = p_total_amount, purchased_on = p_purchased_on, expected_pickup_on = p_expected_pickup_on,
    observations = coalesce(p_observations, '') where id = p_order_id and person_id = p_person_id;
  if not found then raise exception 'Achat introuvable ou personne non correspondante'; end if;
end;
$$;
revoke all on function public.update_bag_order(uuid,uuid,text,text,text,text,integer,numeric,numeric,date,date,text) from public, anon;
grant execute on function public.update_bag_order(uuid,uuid,text,text,text,text,integer,numeric,numeric,date,date,text) to authenticated;
commit;
