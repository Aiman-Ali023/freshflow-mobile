-- 1. Driver payments table with client-generated idempotency key for offline sync
create table if not exists public.driver_payments (
  id uuid primary key default gen_random_uuid(),
  client_payment_id uuid not null unique,
  order_id uuid references public.orders(id) on delete set null,
  customer_id uuid not null references public.customers(id) on delete restrict,
  collected_by uuid not null references auth.users(id) on delete restrict,
  amount numeric(12, 2) not null check (amount > 0),
  payment_method text not null default 'cash' check (payment_method in ('cash', 'bank_transfer', 'cheque')),
  collected_at timestamptz not null,
  synced_at timestamptz not null default now(),
  notes text
);

alter table public.driver_payments enable row level security;

drop policy if exists "driver_payments_select_scope" on public.driver_payments;
create policy "driver_payments_select_scope"
  on public.driver_payments for select
  using (
    collected_by = auth.uid()
    or public.current_user_role() in ('admin', 'warehouse_staff')
  );

drop policy if exists "driver_payments_insert_driver_or_staff" on public.driver_payments;
create policy "driver_payments_insert_driver_or_staff"
  on public.driver_payments for insert
  with check (
    auth.role() = 'authenticated'
    and collected_by = auth.uid()
    and public.current_user_role() in ('driver', 'admin', 'warehouse_staff')
  );

-- 2. Trigger to apply payment to customer balance and record an audit log entry
create or replace function public.apply_driver_payment_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.customers
  set current_balance = greatest(current_balance - new.amount, 0)
  where id = new.customer_id;

  perform public.log_audit_event(
    new.collected_by,
    'DRIVER_PAYMENT_SYNCED',
    'driver_payments',
    new.id,
    jsonb_build_object(
      'client_payment_id', new.client_payment_id,
      'order_id', new.order_id,
      'customer_id', new.customer_id,
      'amount', new.amount,
      'payment_method', new.payment_method,
      'collected_at', new.collected_at
    )
  );

  return new;
end;
$$;

drop trigger if exists trg_apply_driver_payment_sync on public.driver_payments;
create trigger trg_apply_driver_payment_sync
  after insert on public.driver_payments
  for each row execute procedure public.apply_driver_payment_sync();

-- 3. Idempotent batch sync RPC for offline driver queue replays
create or replace function public.sync_driver_payments(
  p_payments jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  v_client_payment_id uuid;
  v_order_id uuid;
  v_customer_id uuid;
  v_amount numeric(12, 2);
  v_method text;
  v_collected_at timestamptz;
  v_notes text;
  v_inserted_id uuid;
  synced_ids jsonb := '[]'::jsonb;
  duplicate_ids jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required to sync driver payments.';
  end if;

  if jsonb_typeof(p_payments) <> 'array' then
    raise exception 'p_payments must be a JSON array.';
  end if;

  for item in select * from jsonb_array_elements(p_payments)
  loop
    v_client_payment_id := (item ->> 'client_payment_id')::uuid;
    v_order_id := nullif(item ->> 'order_id', '')::uuid;
    v_customer_id := (item ->> 'customer_id')::uuid;
    v_amount := (item ->> 'amount')::numeric(12, 2);
    v_method := coalesce(nullif(item ->> 'payment_method', ''), 'cash');
    v_collected_at := coalesce(nullif(item ->> 'collected_at', '')::timestamptz, now());
    v_notes := item ->> 'notes';

    insert into public.driver_payments (
      client_payment_id,
      order_id,
      customer_id,
      collected_by,
      amount,
      payment_method,
      collected_at,
      notes
    )
    values (
      v_client_payment_id,
      v_order_id,
      v_customer_id,
      auth.uid(),
      v_amount,
      v_method,
      v_collected_at,
      v_notes
    )
    on conflict (client_payment_id) do nothing
    returning id into v_inserted_id;

    if v_inserted_id is not null then
      synced_ids := synced_ids || to_jsonb(v_client_payment_id);
    else
      duplicate_ids := duplicate_ids || to_jsonb(v_client_payment_id);
    end if;
  end loop;

  return jsonb_build_object(
    'synced', synced_ids,
    'duplicates_skipped', duplicate_ids
  );
end;
$$;