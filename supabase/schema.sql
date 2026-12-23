-- להריץ פעם אחת ב-Supabase: SQL Editor → New query → Run

create table public.sales (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  card_type text not null check (card_type in (
    'cold', 'hot', 'other', 'conversion',
    'loan_express', 'loan_over', 'loan_express_new', 'loan_over_new', 'loan_express_cold', 'loan_over_cold',
    'loan_express_cold_new', 'loan_over_cold_new', 'loan_choice', 'loan_merge')),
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

-- ---------- קוד שחזור סיסמה ----------
-- לכל משתמש קוד קבוע בן 6 ספרות. אחרי 5 קודים שגויים ברצף האיפוס ננעל,
-- עד שאדמין משחרר אותו במסך ניהול המשתמשים.
create table public.recovery_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text not null check (code ~ '^[0-9]{6}$'),
  seen_at timestamptz,
  failed int not null default 0,
  locked_at timestamptz
);

-- אין גישה לטבלה מהאפליקציה, רק דרך הפונקציות שלמטה
alter table public.recovery_codes enable row level security;
revoke all on public.recovery_codes from public, anon, authenticated;

create function public.new_recovery_code() returns text
  language sql volatile set search_path = ''
as $$
  select lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0');
$$;

-- קוד לכל משתמש קיים
insert into public.recovery_codes (user_id, code)
  select id, public.new_recovery_code() from auth.users
  on conflict do nothing;

-- הקוד של המשתמש המחובר (נוצר אם חסר)
create function public.my_recovery_code() returns table (code text, seen boolean)
  language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.recovery_codes (user_id, code) values (me, public.new_recovery_code())
    on conflict do nothing;
  return query select r.code, r.seen_at is not null from public.recovery_codes r where r.user_id = me;
end;
$$;

create function public.mark_recovery_code_seen() returns void
  language sql security definer set search_path = ''
as $$
  update public.recovery_codes set seen_at = coalesce(seen_at, now()) where user_id = (select auth.uid());
$$;

-- איפוס סיסמה עם הקוד, בלי התחברות. מחזיר 'ok' / 'invalid' / 'locked'.
-- המשתמש מזוהה לפי כתובת המייל הפנימית, שנגזרת משם המשתמש.
create function public.reset_password_with_code(p_email text, p_code text, p_new_password text) returns text
  language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid;
  rec public.recovery_codes;
begin
  if p_new_password is null or char_length(p_new_password) < 6 or octet_length(p_new_password) > 72 then
    raise exception 'password must be 6 to 72 characters' using errcode = '22023';
  end if;
  select u.id into uid from auth.users u where u.email = lower(p_email);
  if uid is null then
    return 'invalid';
  end if;
  select * into rec from public.recovery_codes r where r.user_id = uid for update;
  if not found then
    return 'invalid';
  end if;
  if rec.locked_at is not null then
    return 'locked';
  end if;
  if p_code is null or rec.code <> p_code then
    update public.recovery_codes
       set failed = failed + 1,
           locked_at = case when failed + 1 >= 5 then now() end
     where user_id = uid;
    return case when rec.failed + 1 >= 5 then 'locked' else 'invalid' end;
  end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
         updated_at = now()
   where id = uid;
  update public.recovery_codes set failed = 0 where user_id = uid;
  return 'ok';
end;
$$;

-- שחרור נעילה. לאדמין בלבד.
create function public.admin_unlock_recovery(target uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.recovery_codes set failed = 0, locked_at = null where user_id = target;
end;
$$;

-- רשימת המשתמשים מחזירה גם מי נעול
drop function public.admin_list_users();
create function public.admin_list_users()
  returns table (id uuid, username text, created_at timestamptz, last_sale_at timestamptz,
                 month_sales bigint, month_points bigint, total_sales bigint, locked boolean)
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
           count(s.id),
           exists (select 1 from public.recovery_codes r where r.user_id = u.id and r.locked_at is not null)
    from auth.users u
    left join public.sales s on s.user_id = u.id
    group by u.id
    order by u.created_at;
end;
$$;

revoke all on function public.new_recovery_code() from public, anon, authenticated;
revoke all on function public.my_recovery_code() from public, anon;
revoke all on function public.mark_recovery_code_seen() from public, anon;
revoke all on function public.admin_unlock_recovery(uuid) from public, anon;
revoke all on function public.admin_list_users() from public, anon;
revoke all on function public.reset_password_with_code(text, text, text) from public;
grant execute on function public.my_recovery_code() to authenticated;
grant execute on function public.mark_recovery_code_seen() to authenticated;
grant execute on function public.admin_unlock_recovery(uuid) to authenticated;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.reset_password_with_code(text, text, text) to anon, authenticated;
