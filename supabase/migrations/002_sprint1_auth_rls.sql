-- 1. Helper function to read the current user's role safely
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

-- 2. Automatically create a profile row whenever a new auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_role text;
begin
  requested_role := coalesce(new.raw_user_meta_data ->> 'role', 'customer');
  if requested_role not in ('admin', 'warehouse_staff', 'driver', 'customer') then
    requested_role := 'customer';
  end if;

  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    requested_role
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 3. Enable RLS on all core tables
alter table public.profiles enable row level security;
alter table public.warehouses enable row level security;
alter table public.products enable row level security;
alter table public.product_price_tiers enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.audit_logs enable row level security;

-- 4. Profiles policies: users can view their own profile; admins can view/update all
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  using (auth.uid() = id or public.current_user_role() = 'admin');

drop policy if exists "profiles_update_admin" on public.profiles;
create policy "profiles_update_admin"
  on public.profiles for update
  using (public.current_user_role() = 'admin');

-- 5. Catalog & warehouse policies: authenticated users can read; admin/warehouse_staff can manage
drop policy if exists "warehouses_read_auth" on public.warehouses;
create policy "warehouses_read_auth"
  on public.warehouses for select
  using (auth.role() = 'authenticated');

drop policy if exists "warehouses_write_staff" on public.warehouses;
create policy "warehouses_write_staff"
  on public.warehouses for all
  using (public.current_user_role() in ('admin', 'warehouse_staff'))
  with check (public.current_user_role() in ('admin', 'warehouse_staff'));

drop policy if exists "products_read_auth" on public.products;
create policy "products_read_auth"
  on public.products for select
  using (auth.role() = 'authenticated');

drop policy if exists "products_write_staff" on public.products;
create policy "products_write_staff"
  on public.products for all
  using (public.current_user_role() in ('admin', 'warehouse_staff'))
  with check (public.current_user_role() in ('admin', 'warehouse_staff'));

drop policy if exists "tiers_read_auth" on public.product_price_tiers;
create policy "tiers_read_auth"
  on public.product_price_tiers for select
  using (auth.role() = 'authenticated');

drop policy if exists "tiers_write_staff" on public.product_price_tiers;
create policy "tiers_write_staff"
  on public.product_price_tiers for all
  using (public.current_user_role() in ('admin', 'warehouse_staff'))
  with check (public.current_user_role() in ('admin', 'warehouse_staff'));

-- 6. Customers policies: staff/admin full access; authenticated read
drop policy if exists "customers_read_auth" on public.customers;
create policy "customers_read_auth"
  on public.customers for select
  using (auth.role() = 'authenticated');

drop policy if exists "customers_write_staff" on public.customers;
create policy "customers_write_staff"
  on public.customers for all
  using (public.current_user_role() in ('admin', 'warehouse_staff'))
  with check (public.current_user_role() in ('admin', 'warehouse_staff'));

-- 7. Orders & order_items policies: creator or staff/admin can read; authenticated can create
drop policy if exists "orders_select_scope" on public.orders;
create policy "orders_select_scope"
  on public.orders for select
  using (
    created_by = auth.uid()
    or public.current_user_role() in ('admin', 'warehouse_staff', 'driver')
  );

drop policy if exists "orders_insert_auth" on public.orders;
create policy "orders_insert_auth"
  on public.orders for insert
  with check (auth.role() = 'authenticated' and created_by = auth.uid());

drop policy if exists "orders_update_scope" on public.orders;
create policy "orders_update_scope"
  on public.orders for update
  using (
    (created_by = auth.uid() and is_locked = false)
    or public.current_user_role() in ('admin', 'warehouse_staff', 'driver')
  );

drop policy if exists "order_items_select_scope" on public.order_items;
create policy "order_items_select_scope"
  on public.order_items for select
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and (o.created_by = auth.uid() or public.current_user_role() in ('admin', 'warehouse_staff', 'driver'))
    )
  );

drop policy if exists "order_items_insert_auth" on public.order_items;
create policy "order_items_insert_auth"
  on public.order_items for insert
  with check (auth.role() = 'authenticated');

-- 8. Audit logs policies: authenticated can insert; admin/staff can read
drop policy if exists "audit_logs_insert_auth" on public.audit_logs;
create policy "audit_logs_insert_auth"
  on public.audit_logs for insert
  with check (auth.role() = 'authenticated');

drop policy if exists "audit_logs_select_admin_staff" on public.audit_logs;
create policy "audit_logs_select_admin_staff"
  on public.audit_logs for select
  using (public.current_user_role() in ('admin', 'warehouse_staff'));