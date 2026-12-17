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
-- ---------- ניהול משתמשים (אדמין) ----------
-- ההרשאה נקבעת לפי מזהה המשתמש (auth.uid) מול הטבלה הזו בלבד.
-- שם המשתמש אינו משמש לזיהוי אדמין, כי כל משתמש יכול לשנות את שמו.
create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- אין גישה לטבלה מהאפליקציה: RLS פעיל בלי אף policy, וההרשאות הוסרו
alter table public.admins enable row level security;
revoke all on public.admins from public, anon, authenticated;

create function public.is_admin() returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()));
$$;

-- רשימת המשתמשים עם פעילות החודש (לפי שעון ישראל). לאדמין בלבד.
create function public.admin_list_users()
  returns table (id uuid, username text, created_at timestamptz, last_sale_at timestamptz,
                 month_sales bigint, month_points bigint, total_sales bigint)
  language plpgsql stable security definer set search_path = ''
as $$
declare
  month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem';
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select u.id,
           coalesce(u.raw_user_meta_data->>'username', '')::text,
           u.created_at,
           max(s.sold_at),
           count(s.id) filter (where s.sold_at >= month_start),
           coalesce(sum(s.points) filter (where s.sold_at >= month_start), 0)::bigint,
           count(s.id)
    from auth.users u
    left join public.sales s on s.user_id = u.id
    group by u.id
    order by u.created_at;
end;
$$;

-- קביעת סיסמה חדשה למשתמש. לאדמין בלבד.
create function public.admin_set_password(target uuid, new_password text) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new_password is null or char_length(new_password) < 6 or octet_length(new_password) > 72 then
    raise exception 'password must be 6 to 72 characters' using errcode = '22023';
  end if;
  update auth.users
     set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf', 10)),
         updated_at = now()
   where id = target;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
end;
$$;

-- רק משתמשים מחוברים יכולים לקרוא לפונקציות, והן עצמן בודקות שהקורא אדמין
revoke all on function public.is_admin() from public, anon;
revoke all on function public.admin_list_users() from public, anon;
revoke all on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

-- הוספת אדמין: מריצים ידנית ב-SQL Editor עם מזהה המשתמש (Authentication → Users)
-- insert into public.admins (user_id) values ('<user id>');
