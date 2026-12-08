-- =============================================================
-- Hi B Store - هاي بي ستور | مخطط قاعدة البيانات (Supabase / PostgreSQL)
-- نفّذ هذا الملف كاملًا في: Supabase Dashboard -> SQL Editor -> New query
-- =============================================================

create extension if not exists pgcrypto;

-- ---------- التصنيفات ----------
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique not null,
  image_url text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- المنتجات ----------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text default '',
  price numeric(12,2) not null check (price >= 0),
  sale_price numeric(12,2) check (sale_price is null or (sale_price >= 0 and sale_price < price)),
  category_id uuid references public.categories(id) on delete set null,
  images text[] not null default '{}',
  colors text[] not null default '{}',
  sizes text[] not null default '{}',
  stock int not null default 0 check (stock >= 0),
  is_featured boolean not null default false,
  is_new boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- الطلبات ----------
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  phone text not null,
  city text default '',
  address text not null,
  notes text default '',
  total numeric(12,2) not null,
  status text not null default 'جديد' check (status in ('جديد','قيد التجهيز','تم الشحن','مكتمل','ملغي')),
  created_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  price numeric(12,2) not null,
  quantity int not null check (quantity > 0),
  color text,
  size text
);

-- ---------- إعدادات المتجر (تُعدَّل من لوحة التحكم دون لمس الكود) ----------
create table if not exists public.store_settings (
  key text primary key,
  value text
);

-- ---------- المديرون (مرتبطون بمستخدمي Supabase Auth) ----------
create table if not exists public.admin_users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role text not null default 'admin',
  created_at timestamptz not null default now()
);

-- ---------- سجل محاولات الدخول + نظام الحظر التدريجي (يُدار من الخادم) ----------
create table if not exists public.login_attempts (
  id bigint generated always as identity primary key,
  identifier text not null,
  success boolean not null,
  created_at timestamptz not null default now()
);

create table if not exists public.login_lockouts (
  identifier text primary key,             -- البريد الإلكتروني بأحرف صغيرة (مفتاح الحظر)
  fail_count int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

-- إزالة السجلات القديمة تلقائيًا
create index if not exists idx_login_attempts_time on public.login_attempts(created_at);

-- ---------- الإعدادات الافتراضية ----------
insert into public.store_settings (key, value) values
  ('store_name', 'هاي بي ستور'),
  ('store_name_en', 'Hi B Store'),
  ('logo_url', ''),
  ('whatsapp', '967781240044'),
  ('phone', '967781240044'),
  ('currency', 'ر.ي'),
  ('description', 'متجر إلكتروني شامل يوفر الملابس والإلكترونيات والأحذية والإكسسوارات والأدوات المنزلية في مكان واحد.'),
  ('address', 'اليمن'),
  ('email', ''),
  ('facebook', ''),
  ('instagram', ''),
  ('tiktok', ''),
  ('twitter', '')
on conflict (key) do nothing;

-- ---------- تفعيل حماية الصفوف RLS ----------
alter table public.categories     enable row level security;
alter table public.products       enable row level security;
alter table public.orders         enable row level security;
alter table public.order_items    enable row level security;
alter table public.store_settings enable row level security;
alter table public.admin_users    enable row level security;
alter table public.login_attempts enable row level security;
alter table public.login_lockouts enable row level security;

-- دالة مساعدة: هل المستخدم الحالي مدير؟
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admin_users where id = auth.uid());
$$;

-- ---------- السياسات ----------
-- التصنيفات والمنتجات: قراءة عامة، كتابة للمدير فقط
create policy "public read categories" on public.categories for select using (true);
create policy "admin write categories" on public.categories for all
  using (public.is_admin()) with check (public.is_admin());

create policy "public read products" on public.products for select using (true);
create policy "admin write products" on public.products for all
  using (public.is_admin()) with check (public.is_admin());

-- الإعدادات: قراءة عامة، كتابة للمدير فقط
create policy "public read settings" on public.store_settings for select using (true);
create policy "admin write settings" on public.store_settings for all
  using (public.is_admin()) with check (public.is_admin());

-- الطلبات: لا وصول مباشر للزوار إطلاقًا (الإنشاء عبر دالة create_order فقط)
create policy "admin read orders" on public.orders for all
  using (public.is_admin()) with check (public.is_admin());
create policy "admin read order_items" on public.order_items for all
  using (public.is_admin()) with check (public.is_admin());

-- جداول الإدارة: لا وصول للزوار إطلاقًا
create policy "admin read admin_users" on public.admin_users for select using (public.is_admin());

-- ---------- دالة إنشاء الطلب (آمنة، تحسب الإجمالي من الأسعار المخزنة في القاعدة) ----------
create or replace function public.create_order(p_customer jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_order_id uuid;
  v_total numeric(12,2) := 0;
  it jsonb;
  v_price numeric(12,2);
  v_qty int;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'السلة فارغة';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'عدد المنتجات في الطلب كبير جدًا';
  end if;

  -- حساب الإجمالي من أسعار قاعدة البيانات (لا يثق بأسعار العميل أبدًا)
  for it in select * from jsonb_array_elements(p_items) loop
    select price into v_price from public.products
     where id = (it->>'product_id')::uuid and active = true;
    if not found then
      raise exception 'أحد المنتجات غير متوفر';
    end if;
    v_qty := greatest(1, least(10, coalesce((it->>'quantity')::int, 1)));
    v_total := v_total + v_price * v_qty;
  end loop;

  insert into public.orders (customer_name, phone, city, address, notes, total)
  values (
    left(trim(p_customer->>'name'), 100),
    left(trim(p_customer->>'phone'), 30),
    left(coalesce(trim(p_customer->>'city'), ''), 100),
    left(trim(p_customer->>'address'), 300),
    left(coalesce(trim(p_customer->>'notes'), ''), 500),
    v_total
  ) returning id into v_order_id;

  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := greatest(1, least(10, coalesce((it->>'quantity')::int, 1)));
    insert into public.order_items (order_id, product_id, product_name, price, quantity, color, size)
    select v_order_id, p.id, p.name, p.price, v_qty, nullif(trim(it->>'color'),''), nullif(trim(it->>'size'),'')
    from public.products p where p.id = (it->>'product_id')::uuid;
    update public.products set stock = greatest(0, stock - v_qty) where id = (it->>'product_id')::uuid;
  end loop;

  return jsonb_build_object('order_id', v_order_id, 'total', v_total);
end $$;

grant execute on function public.create_order(jsonb, jsonb) to anon, authenticated;

-- ---------- تخزين الصور ----------
insert into storage.buckets (id, name, public) values ('product-images', 'product-images', true)
on conflict (id) do nothing;

create policy "public read images" on storage.objects for select
  using (bucket_id = 'product-images');
create policy "admin write images" on storage.objects for all
  using (bucket_id = 'product-images' and public.is_admin())
  with check (bucket_id = 'product-images' and public.is_admin());

-- ---------- تنظيف دوري للسجلات القديمة (اختياري) ----------
-- يمكن إنشاء Scheduled Function في Supabase لتنفيذ:
-- delete from public.login_attempts where created_at < now() - interval '30 days';
