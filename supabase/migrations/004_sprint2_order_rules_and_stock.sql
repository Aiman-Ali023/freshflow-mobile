-- 1. Add Sprint 2 columns to orders if not already present
alter table public.orders
  add column if not exists cutoff_flagged boolean not null default false,
  add column if not exists stock_deducted boolean not null default false,
  add column if not exists delivery_date date;

-- 2. Reusable helper to write audit log entries
create or replace function public.log_audit_event(
  p_actor_id uuid,
  p_action text,
  p_table_name text,
  p_record_id uuid,
  p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.audit_logs (actor_id, action, table_name, record_id, details)
  values (p_actor_id, p_action, p_table_name, p_record_id, coalesce(p_details, '{}'::jsonb));
end;
$$;

-- 3. 3:00 PM PKT cutoff validation & default delivery date on order insert
create or replace function public.apply_order_cutoff_rule()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  pkt_now timestamp := (now() at time zone 'Asia/Karachi');
  cutoff_time time := time '15:00:00';
begin
  if pkt_now::time > cutoff_time then
    new.cutoff_flagged := true;
    new.delivery_date := coalesce(new.delivery_date, (pkt_now::date + interval '2 days')::date);
  else
    new.cutoff_flagged := false;
    new.delivery_date := coalesce(new.delivery_date, (pkt_now::date + interval '1 day')::date);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_order_cutoff_rule on public.orders;
create trigger trg_order_cutoff_rule
  before insert on public.orders
  for each row execute procedure public.apply_order_cutoff_rule();

-- 4. Credit limit flagging & order locking enforcement on orders
create or replace function public.enforce_order_credit_and_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cust_limit numeric(12, 2);
  cust_balance numeric(12, 2);
  projected_exposure numeric(12, 2);
begin
  -- Block modifications if order is already locked (unless explicitly unlocking by admin)
  if tg_op = 'UPDATE' and old.is_locked = true and new.is_locked = true then
    if new.status is distinct from old.status
       or new.total_amount is distinct from old.total_amount
       or new.customer_id is distinct from old.customer_id
       or new.delivery_date is distinct from old.delivery_date then
      raise exception 'Order % is locked and cannot be modified.', old.id;
    end if;
  end if;

  -- Lock order automatically once confirmed, dispatched, or delivered
  if new.status in ('confirmed', 'dispatched', 'delivered') then
    new.is_locked := true;
  end if;

  -- Check credit limit against projected balance
  select c.credit_limit, c.current_balance
    into cust_limit, cust_balance
  from public.customers c
  where c.id = new.customer_id;

  if found then
    projected_exposure := coalesce(cust_balance, 0) + coalesce(new.total_amount, 0);
    if coalesce(cust_limit, 0) > 0 and projected_exposure > cust_limit then
      new.credit_flagged := true;
    else
      new.credit_flagged := false;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_order_credit_and_lock on public.orders;
create trigger trg_order_credit_and_lock
  before insert or update on public.orders
  for each row execute procedure public.enforce_order_credit_and_lock();

-- 5. Stock deduction trigger when an order transitions to confirmed or dispatched
create or replace function public.deduct_stock_on_order_confirm()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  item record;
  available_qty integer;
begin
  if new.status in ('confirmed', 'dispatched')
     and coalesce(old.status, '') not in ('confirmed', 'dispatched')
     and new.stock_deducted = false then

    for item in
      select oi.product_id, oi.quantity, p.stock_qty, p.name
      from public.order_items oi
      join public.products p on p.id = oi.product_id
      where oi.order_id = new.id
    loop
      available_qty := item.stock_qty - item.quantity;
      if available_qty < 0 then
        raise exception 'Insufficient stock for product % (available: %, requested: %)',
          item.name, item.stock_qty, item.quantity;
      end if;

      update public.products
      set stock_qty = available_qty
      where id = item.product_id;

      perform public.log_audit_event(
        auth.uid(),
        'STOCK_DEDUCTED',
        'products',
        item.product_id,
        jsonb_build_object(
          'order_id', new.id,
          'deducted_qty', item.quantity,
          'remaining_stock', available_qty
        )
      );
    end loop;

    new.stock_deducted := true;

    -- Increase customer balance when order is confirmed/dispatched
    update public.customers
    set current_balance = current_balance + new.total_amount
    where id = new.customer_id;

    perform public.log_audit_event(
      auth.uid(),
      'ORDER_CONFIRMED_AND_LOCKED',
      'orders',
      new.id,
      jsonb_build_object(
        'status', new.status,
        'total_amount', new.total_amount,
        'credit_flagged', new.credit_flagged,
        'cutoff_flagged', new.cutoff_flagged
      )
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_deduct_stock_on_order_confirm on public.orders;
create trigger trg_deduct_stock_on_order_confirm
  before update on public.orders
  for each row execute procedure public.deduct_stock_on_order_confirm();

-- 6. Audit log trigger for new order creation
create or replace function public.log_order_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.log_audit_event(
    coalesce(new.created_by, auth.uid()),
    'ORDER_CREATED',
    'orders',
    new.id,
    jsonb_build_object(
      'customer_id', new.customer_id,
      'total_amount', new.total_amount,
      'cutoff_flagged', new.cutoff_flagged,
      'credit_flagged', new.credit_flagged,
      'delivery_date', new.delivery_date
    )
  );
  return new;
end;
$$;

drop trigger if exists trg_log_order_created on public.orders;
create trigger trg_log_order_created
  after insert on public.orders
  for each row execute procedure public.log_order_created();