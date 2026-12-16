-- להריץ פעם אחת ב-Supabase: SQL Editor → New query → Run

create table public.sales (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  card_type text not null check (card_type in ('cold', 'hot', 'other', 'conversion')),
  points    integer not null check (points > 0),
  extras    text[] not null default '{}', -- השאלות שנענו ב"כן"
  sold_at   timestamptz not null default now()
);

create index sales_user_time on public.sales (user_id, sold_at desc);

-- הרשאת גישה לטבלה למשתמשים מחוברים בלבד
grant select, insert, delete on public.sales to authenticated;

-- כל משתמש רואה, מוסיף ומוחק רק את המכירות של עצמו
alter table public.sales enable row level security;

create policy "sales: select own" on public.sales
  for select to authenticated using (auth.uid() = user_id);

create policy "sales: insert own" on public.sales
  for insert to authenticated with check (auth.uid() = user_id);

create policy "sales: delete own" on public.sales
  for delete to authenticated using (auth.uid() = user_id);
