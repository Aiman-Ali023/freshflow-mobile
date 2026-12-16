-- Function to get unit price for a product at a given order quantity
create or replace function public.get_tier_unit_price(
  p_product_id uuid,
  p_quantity integer
)
returns numeric
language sql
stable
set search_path = public
as $$
  select coalesce(
    (
      select ppt.tier_price
      from public.product_price_tiers ppt
      where ppt.product_id = p_product_id
        and ppt.min_qty <= p_quantity
      order by ppt.min_qty desc
      limit 1
    ),
    (
      select p.base_price
      from public.products p
      where p.id = p_product_id
    )
  );
$$;

-- Trigger function to apply tier pricing on order_items insert/update and refresh order total
create or replace function public.apply_tier_pricing_to_order_item()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  resolved_price numeric(12, 2);
begin
  resolved_price := public.get_tier_unit_price(new.product_id, new.quantity);
  new.unit_price := resolved_price;
  new.line_total := round(resolved_price * new.quantity, 2);

  update public.orders
  set total_amount = (
    select coalesce(sum(oi.line_total), 0)
    from public.order_items oi
    where oi.order_id = new.order_id
  )
  where id = new.order_id;

  return new;
end;
$$;

drop trigger if exists trg_apply_tier_pricing on public.order_items;
create trigger trg_apply_tier_pricing
  before insert or update of product_id, quantity on public.order_items
  for each row execute procedure public.apply_tier_pricing_to_order_item();