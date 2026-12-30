(() => {
  'use strict';

  const CARDS = {
    cold:  { label: 'כרטיס קר',      points: 76, serial: '0001', ask: ['ultimate', 'standing', 'marketing'] },
    hot:   { label: 'כרטיס חם',      points: 55, serial: '0002', ask: ['ultimate', 'standing', 'marketing'] },
    other: { label: 'יתר הכרטיסים', points: 40, serial: '0003', ask: ['standing', 'marketing'] },
    // כרטיס זמני: מ-1.1.2027 הוא לא מוצג במסך הבית, אבל המכירות שלו נשארות בהיסטוריה
    conversion: { label: 'הסבה', points: 25, serial: '0004', ask: [], until: new Date(2027, 0, 1) },
  };
  // הלוואות: נרשמות בלחיצה אחת, בלי שאלות. מוצגות בזוגות לפי הסדר כאן (אקספרס מימין, מחוץ למסגרת משמאל).
  const EXPRESS = 'הלוואת אקספרס', OVER = 'הלוואה מחוץ למסגרת';
  const LOANS = {
    loan_express:          { name: EXPRESS, group: 'חם', points: 55 },
    loan_over:             { name: OVER, group: 'חם', points: 60 },
    loan_express_new:      { name: EXPRESS, group: 'חם לקוח חדש', points: 65 },
    loan_over_new:         { name: OVER, group: 'חם לקוח חדש', points: 70 },
    loan_express_cold:     { name: EXPRESS, group: 'קר', points: 70 },
    loan_over_cold:        { name: OVER, group: 'קר', points: 75 },
    loan_express_cold_new: { name: EXPRESS, group: 'קר חדש', points: 80 },
    loan_over_cold_new:    { name: OVER, group: 'קר חדש', points: 90 },
    loan_choice:           { name: 'צ׳ויס', points: 70 },
    loan_merge:            { name: 'חחק צירוף/התאמה', points: 60 },
  };
  for (const l of Object.values(LOANS)) Object.assign(l, { label: [l.name, l.group].filter(Boolean).join(' '), ask: [] });
  const ITEMS = { ...CARDS, ...LOANS };
  // נקודות שנוספו ישירות במסד הנתונים מסומנות כך: הן נספרות בנקודות, אבל לא כמכירה ולא מוצגות בהיסטוריה
  const MANUAL = 'תוספת ידנית';
  const shown = (list) => list.filter((s) => !s.extras?.includes(MANUAL));
  // רשומת נקודות שהמשתמש הוסיף מההיסטוריה: מוצגת שם, אבל לא נספרת כמכירה
  const ENTRY = 'manual', ENTRY_LABEL = 'הוספה ידנית', ENTRY_MAX = 99999;
  const realSales = (list) => shown(list).filter((s) => s.type !== ENTRY);
  const TAP_GUARD = 350;  // מונע מהקשה כפולה לענות על שאלה שרק הופיעה
  const CARD_REST = 700;  // מונע מהקשה נוספת לפתוח מכירה חדשה מיד אחרי סיום
  // שאלות כן/לא אחרי לחיצה על כרטיס; כל "כן" מוסיף את הנקודות של אותה תוספת
  const QUESTIONS = {
    ultimate:  { text: 'הנפקה אולטימטיבית?', tag: 'אולטימטיבית', points: 10 },
    standing:  { text: 'העברת הו״ק?',        tag: 'הו״ק', points: 10 },
    marketing: { text: 'דפי פירוט דיגיטליים?', tag: 'דפי פירוט', points: 10 },
  };
  // הנקודות ניתנות לשינוי בהגדרות, לכל משתמש בנפרד: כרטיסים, הלוואות ותוספות
  const POINTS_MAX = 9999;
  const DEFAULTS = Object.fromEntries(Object.entries({ ...ITEMS, ...QUESTIONS }).map(([k, i]) => [k, i.points]));
  const minPoints = (key) => (QUESTIONS[key] ? 0 : 1); // תוספת יכולה להיות שווה 0, מכירה לא
  // נשמרים רק ערכים ששונו ותקינים; כל השאר לפי ברירת המחדל
  const cleanPoints = (raw) => Object.fromEntries(Object.keys(DEFAULTS)
    .filter((k) => Number.isInteger(raw?.[k]) && raw[k] >= minPoints(k) && raw[k] <= POINTS_MAX && raw[k] !== DEFAULTS[k])
    .map((k) => [k, raw[k]]));
  const BONUS_ENABLED = true; // false מסתיר את לשונית מחשבון הבונוס
  const MIN_WAGE = 35.4; // שכר המינימום לשעה מ-1.4.2026 (182 שעות בחודש); מתעדכן כל אפריל
  const BONUS_WAGE = 35.69; // הסכום הקבוע בנוסחת הבונוס
  // מקדם מצוינות לפי אחוז העמידה ביעד: [מאחוז, מקדם]. מעל 120% המקדם לא גדל עוד, אבל הבונוס כן.
  const EXCELLENCE = [[120, 1.2], [100, 1.1], [80, 1], [60, 0.9], [0, 0.8]];
  const cfg = window.APP_CONFIG || {};
  const $ = (s) => document.querySelector(s);

  /* ================= שכבת נתונים ================= */

  function base32(bytes) {
    const A = 'abcdefghijklmnopqrstuvwxyz234567';
    let bits = 0, val = 0, out = '';
    for (const b of bytes) {
      val = (val << 8) | b; bits += 8;
      while (bits >= 5) { out += A[(val >>> (bits - 5)) & 31]; bits -= 5; }
      val &= (1 << bits) - 1;
    }
    if (bits) out += A[(val << (5 - bits)) & 31];
    return out;
  }
  const normName = (n) => n.trim().toLowerCase();

  function cloudStore() {
    const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
    const toEmail = (name) => {
      const local = 'u' + base32(new TextEncoder().encode(normName(name)));
      if (local.length > 64) throw new Error('שם המשתמש ארוך מדי');
      return `${local}@${cfg.emailDomain || 'cal-culator.app'}`;
    };
    const userOf = (session) => session?.user
      ? { id: session.user.id, name: session.user.user_metadata?.username || '', points: session.user.user_metadata?.points } : null;
    const row = (r) => ({ id: r.id, type: r.card_type, points: r.points, extras: r.extras || [], at: new Date(r.sold_at).getTime() });
    const check = (error) => {
      if (!error) return;
      const m = error.message || '';
      if (/already registered/i.test(m)) throw new Error('שם המשתמש כבר תפוס');
      if (/invalid login/i.test(m)) throw new Error('שם משתמש או סיסמה שגויים');
      if (/different from the old/i.test(m)) throw new Error('הסיסמה החדשה זהה לנוכחית');
      if (/not allowed/i.test(m)) throw new Error('אין הרשאה לפעולה הזו');
      if (/user not found/i.test(m)) throw new Error('המשתמש לא נמצא');
      if (/password/i.test(m)) throw new Error('הסיסמה חייבת להכיל לפחות 6 תווים');
      if (/fetch|network/i.test(m)) throw new Error('אין חיבור לשרת, נסה שוב');
      throw new Error('שגיאה: ' + m);
    };
    return {
      local: false,
      async current() { return userOf((await sb.auth.getSession()).data.session); },
      async signUp(name, password) {
        const { data, error } = await sb.auth.signUp({
          email: toEmail(name), password, options: { data: { username: name.trim() } },
        });
        check(error);
        if (!data.session) throw new Error('יש לכבות את "Confirm email" בהגדרות Supabase');
        return userOf(data.session);
      },
      async signIn(name, password) {
        const { data, error } = await sb.auth.signInWithPassword({ email: toEmail(name), password });
        check(error);
        return userOf(data.session);
      },
      async signOut() { await sb.auth.signOut(); },
      async list(from, to) {
        const { data, error } = await sb.from('sales').select('id,card_type,points,extras,sold_at')
          .gte('sold_at', from).lt('sold_at', to).order('sold_at', { ascending: false });
        check(error);
        return data.map(row);
      },
      async first() {
        const { data, error } = await sb.from('sales').select('sold_at').order('sold_at').limit(1);
        check(error);
        return data[0] ? new Date(data[0].sold_at).getTime() : null;
      },
      async add(type, points, extras, at) {
        const { data, error } = await sb.from('sales')
          .insert({ card_type: type, points, extras, ...(at && { sold_at: new Date(at).toISOString() }) }).select().single();
        check(error);
        return row(data);
      },
      async remove(id) { check((await sb.from('sales').delete().eq('id', id)).error); },
      // קוד שחזור: נוצר בשרת בקריאה הראשונה. null כשאין קוד לחשבון (אדמין).
      async recovery() {
        const { data, error } = await sb.rpc('my_recovery_code');
        if (error || !data?.length) return null;
        return { code: data[0].code, seen: data[0].seen };
      },
      async recoverySeen() { await sb.rpc('mark_recovery_code_seen'); },
      async resetWithCode(name, code, password) {
        const { data, error } = await sb.rpc('reset_password_with_code', { p_email: toEmail(name), p_code: code, p_new_password: password });
        check(error);
        if (data === 'locked') throw new Error('האיפוס נחסם אחרי יותר מדי ניסיונות. פנו למנהל כדי לשחרר את החסימה.');
        if (data !== 'ok') throw new Error('שם המשתמש או קוד השחזור שגויים');
      },
      async changePassword(next) {
        check((await sb.auth.updateUser({ password: next })).error);
      },
      // הנקודות האישיות נשמרות בפרטי החשבון של המשתמש המחובר בלבד
      async points() {
        const { data, error } = await sb.auth.getUser();
        check(error);
        return data.user?.user_metadata?.points;
      },
      async savePoints(points) { check((await sb.auth.updateUser({ data: { points } })).error); },
      // ניהול משתמשים: השרת בודק בכל קריאה שהמשתמש המחובר הוא אדמין
      async isAdmin() {
        const { data, error } = await sb.rpc('is_admin');
        return !error && data === true;
      },
      async adminUsers() {
        const { data, error } = await sb.rpc('admin_list_users');
        check(error);
        return data.map((u) => ({
          id: u.id, name: u.username, locked: u.locked === true,
        }));
      },
      async adminUnlock(id) {
        check((await sb.rpc('admin_unlock_recovery', { target: id })).error);
      },
      async adminSetPassword(id, password) {
        check((await sb.rpc('admin_set_password', { target: id, new_password: password })).error);
      },
    };
  }

  function localStore() {
    const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
    const set = (k, v) => localStorage.setItem(k, JSON.stringify(v));
    const hash = async (s) => base32(new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
    let user = get('cc.session', null);
    const key = () => 'cc.sales.' + user.id;
    const login = (u) => { user = u; set('cc.session', u); return u; };
    return {
      local: true,
      async current() { return user; },
      async signUp(name, password) {
        const users = get('cc.users', {}), id = normName(name);
        if (users[id]) throw new Error('שם המשתמש כבר תפוס');
        users[id] = { name: name.trim(), hash: await hash(id + ':' + password) };
        set('cc.users', users);
        return login({ id, name: name.trim() });
      },
      async signIn(name, password) {
        const id = normName(name), u = get('cc.users', {})[id];
        if (!u || u.hash !== await hash(id + ':' + password)) throw new Error('שם משתמש או סיסמה שגויים');
        return login({ id, name: u.name });
      },
      async signOut() { user = null; localStorage.removeItem('cc.session'); },
      async list(from, to) {
        const a = Date.parse(from), b = Date.parse(to);
        return get(key(), []).filter((s) => s.at >= a && s.at < b).sort((x, y) => y.at - x.at);
      },
      async first() {
        const all = get(key(), []);
        return all.length ? Math.min(...all.map((s) => s.at)) : null;
      },
      async add(type, points, extras, at) {
        const sale = { id: crypto.randomUUID(), type, points, extras, at: at || Date.now() };
        set(key(), [...get(key(), []), sale]);
        return sale;
      },
      async remove(id) { set(key(), get(key(), []).filter((s) => s.id !== id)); },
      async points() { return get('cc.points.' + user.id, {}); },
      async savePoints(points) { set('cc.points.' + user.id, points); },
      async isAdmin() { return false; }, // אין ניהול משתמשים במצב מקומי
      async recovery() { return null; }, // אין קוד שחזור במצב מקומי
      async recoverySeen() {},
      async resetWithCode() { throw new Error('איפוס בקוד לא זמין במצב מקומי'); },
      async changePassword(next) {
        const users = get('cc.users', {}), u = users[user.id];
        if (!u) throw new Error('המשתמש לא נמצא');
        u.hash = await hash(user.id + ':' + next);
        set('cc.users', users);
      },
    };
  }

  // ‎?local בכתובת מריץ במצב מקומי, לבדיקות בלי לגעת בנתונים האמיתיים
  const useCloud = cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase && location.search !== '?local';
  const store = useCloud ? cloudStore() : localStore();

  /* ================= מצב ================= */

  const pad = (n) => String(n).padStart(2, '0');
  const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const keyDate = (key) => { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1); };
  const dayKey = (t) => { const d = new Date(t); return `${monthKey(d)}-${pad(d.getDate())}`; };
  const sum = (list) => list.reduce((n, s) => n + s.points, 0);
  const fmt = (n) => n.toLocaleString('en-US');

  const state = {
    user: null,
    admin: false, // נקבע רק לפי תשובת השרת
    points: {},     // נקודות שהמשתמש שינה מברירת המחדל
    recovery: null, // { code, seen } או null כשאין קוד לחשבון
    view: 'home',
    kind: 'cards', // מה מוצג במסך הבית: cards או loans
    month: monthKey(new Date()),
    firstMonth: monthKey(new Date()),
    cache: new Map(), // monthKey -> מכירות, מהחדשה לישנה
    removed: new Set(), // מזהי מכירות שנמחקו כאן, כדי שרענון באמצע לא יחזיר אותן
    confirm: null,      // מזהה המכירה שמחכה לאישור מחיקה
  };
  const salesOf = (key) => {
    if (!state.cache.has(key)) state.cache.set(key, []);
    return state.cache.get(key);
  };

  async function loadMonth(key, force) {
    if (!force && state.cache.has(key)) return;
    const from = keyDate(key), to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
    const asked = performance.now();
    const list = await store.list(from.toISOString(), to.toISOString());
    // הרענון לא דורס פעולות שהתרחשו בזמן שהוא היה בדרך: מכירות שממתינות לשמירה
    // או שנשמרו אחרי שהבקשה יצאה נשארות, ומכירות שנמחקו כאן לא חוזרות.
    const ids = new Set(list.map((s) => s.id));
    const mine = (state.cache.get(key) || []).filter((s) => s.pending || (s.savedAt >= asked && !ids.has(s.id)));
    state.cache.set(key, [...mine, ...list.filter((s) => !state.removed.has(s.id))]);
  }

  async function refresh(force) {
    const now = monthKey(new Date());
    try {
      const [first] = await Promise.all([store.first(), loadMonth(now, force), loadMonth(state.month, force)]);
      state.firstMonth = first ? monthKey(new Date(first)) : now;
    } catch (e) { toast(e.message); }
    render();
  }

  /* ================= תצוגה ================= */

  function setNum(el, value) {
    const text = fmt(value);
    if (el.textContent === text) return;
    el.textContent = text;
    el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
  }

  function renderMonths() {
    const now = new Date(), list = $('#monthList');
    const stop = state.firstMonth < state.month ? state.firstMonth : state.month;
    const name = new Intl.DateTimeFormat('he-IL', { month: 'long' });
    list.textContent = '';
    for (let d = new Date(now.getFullYear(), now.getMonth(), 1); monthKey(d) >= stop; d.setMonth(d.getMonth() - 1)) {
      const key = monthKey(d), li = document.createElement('li'), btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sheet__item' + (key === state.month ? ' is-current' : '');
      btn.dataset.month = key;
      const text = document.createElement('span'), year = document.createElement('small');
      text.textContent = name.format(d);
      year.textContent = key === monthKey(now) ? 'החודש הנוכחי' : String(d.getFullYear());
      btn.append(text, year);
      li.append(btn);
      list.append(li);
      if (key === state.month) $('#month').textContent = `${name.format(d)} ${d.getFullYear()}`;
    }
  }

  function closeMonths() { $('#monthSheet').hidden = true; }

  let confirmTimer;
  function renderHistory() {
    const box = $('#history');
    box.textContent = '';
    const sales = shown(salesOf(state.month));
    if (!sales.length) {
      box.innerHTML = '<p class="empty">עדיין אין מכירות בחודש הזה</p>';
      return;
    }
    const dayFmt = new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
    const timeFmt = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit' });
    const days = new Map();
    for (const s of sales) {
      const k = dayKey(s.at);
      if (!days.has(k)) days.set(k, []);
      days.get(k).push(s);
    }
    for (const list of days.values()) {
      const day = document.createElement('div');
      day.className = 'day';
      day.innerHTML = '<div class="day__head"><strong></strong><span></span></div><ul class="day__list"></ul>';
      day.querySelector('strong').textContent = dayFmt.format(list[0].at);
      day.querySelector('span').textContent = `${fmt(sum(list))} נקודות`;
      for (const s of list) {
        const li = document.createElement('li');
        li.className = `sale card--${s.type}${s.pending ? ' is-pending' : ''}`;
        li.innerHTML = `<span class="sale__chip"></span>
          <span class="sale__main"><span class="sale__title"></span><span class="sale__meta"><span class="sale__time"></span></span></span>
          <span class="sale__pts"></span>
          <button class="sale__del" type="button" aria-label="מחיקת מכירה">
            <svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>`;
        li.querySelector('.sale__title').textContent = s.type === ENTRY ? ENTRY_LABEL : ITEMS[s.type]?.label || s.type;
        li.querySelector('.sale__time').textContent = timeFmt.format(s.at);
        li.querySelector('.sale__pts').textContent = `+${fmt(s.points)}`;
        for (const k of s.extras || []) {
          const tag = document.createElement('span');
          tag.className = 'sale__tag';
          tag.textContent = QUESTIONS[k]?.tag || k;
          li.querySelector('.sale__meta').append(tag);
        }
        const del = li.querySelector('.sale__del');
        if (s.type === ENTRY) del.setAttribute('aria-label', 'מחיקת הנקודות');
        del.disabled = !!s.pending;
        if (state.confirm === s.id) {
          del.classList.add('is-confirm');
          del.textContent = 'למחוק?';
        }
        del.addEventListener('click', () => {
          clearTimeout(confirmTimer);
          if (state.confirm === s.id) { state.confirm = null; return removeSale(s); }
          // מצב האישור שמור לפי מכירה, כך שציור מחדש של הרשימה לא מבטל אותו
          state.confirm = s.id;
          confirmTimer = setTimeout(() => { state.confirm = null; if (state.view === 'history') renderHistory(); }, 3000);
          renderHistory();
        });
        day.querySelector('ul').append(li);
      }
      box.append(day);
    }
  }

  function render() {
    const today = dayKey(Date.now());
    const monthSales = salesOf(state.month);
    const todaySales = salesOf(monthKey(new Date())).filter((s) => dayKey(s.at) === today);
    const count = (n) => (n === 1 ? 'מכירה אחת' : `${n} מכירות`);
    setNum($('#monthPts'), sum(monthSales));
    setNum($('#todayPts'), sum(todaySales));
    $('#monthCnt').textContent = count(realSales(monthSales).length);
    $('#todayCnt').textContent = count(realSales(todaySales).length);
    renderMonths();
    const home = state.view === 'home';
    $('#kind').hidden = !home;
    $('#home').hidden = !home || state.kind !== 'cards';
    $('#loans').hidden = !home || state.kind !== 'loans';
    $('#simOpen').hidden = !home || state.kind !== 'loans';
    document.querySelectorAll('[data-kind]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.kind === state.kind);
      b.setAttribute('aria-pressed', b.dataset.kind === state.kind);
    });
    $('#history').hidden = $('#entryOpen').hidden = state.view !== 'history';
    $('#bonus').hidden = state.view !== 'bonus';
    $('#admin').hidden = state.view !== 'admin';
    $('#account').hidden = state.view !== 'account';
    $('#month').hidden = ['account', 'admin'].includes(state.view); // אין משמעות לחודש במסכים האלה
    $('#codePanel').hidden = !state.recovery;
    $('#accountCode').textContent = $('#dialogCode').textContent = state.recovery ? showCode(state.recovery.code) : '';
    document.querySelector('[data-view="admin"]').hidden = !state.admin;
    document.querySelector('.stats').hidden = ['bonus', 'admin', 'account'].includes(state.view);
    document.querySelectorAll('[data-view]').forEach((b) =>
      b.classList.toggle('is-active', b.dataset.view === state.view));
    if (state.view === 'history') renderHistory();
    if (state.view === 'bonus') renderBonus(true);
  }

  // ---------- התחברות: קוד שחזור ועדכון סיסמה ----------
  const showCode = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;

  async function copyCode(btn) {
    const code = state.recovery?.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // דפדפנים שחוסמים את הלוח: העתקה דרך שדה זמני
      const t = Object.assign(document.createElement('textarea'), { value: code });
      t.style.cssText = 'position:fixed;opacity:0';
      document.body.append(t); t.select();
      document.execCommand('copy'); t.remove();
    }
    const label = btn.querySelector('span');
    label.textContent = 'הועתק';
    setTimeout(() => { label.textContent = 'העתקה'; }, 1800);
  }

  async function submitPassword(e) {
    e.preventDefault();
    const next = $('#newPassword').value;
    const err = $('#passwordError'), btn = $('#passwordSubmit');
    err.hidden = true;
    try {
      if (next.length < 6) throw new Error('הסיסמה חייבת להכיל לפחות 6 תווים');
      btn.disabled = true;
      await store.changePassword(next);
      $('#passwordForm').reset();
      toast('הסיסמה עודכנה');
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
    } finally { btn.disabled = false; }
  }

  // ---------- ניהול משתמשים (אדמין בלבד) ----------
  async function loadAdmin() {
    const box = $('#adminList');
    try {
      const users = await store.adminUsers();
      if (!state.admin || state.view !== 'admin') return;
      $('#adminTotal').textContent = fmt(users.length);
      box.replaceChildren(...users.map(adminRow));
    } catch (ex) {
      box.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: ex.message }));
    }
  }

  // שמות המשתמשים מגיעים מהמשתמשים עצמם, ולכן נכתבים רק כטקסט ולא כ-HTML
  function adminRow(u) {
    const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text || '' });
    const li = el('li', 'user');
    const main = el('div', 'user__main');
    main.append(el('strong', 'user__name', u.name || '(ללא שם)'));
    const open = el('button', 'user__btn', 'עדכון סיסמה');
    open.type = 'button';
    const head = el('div', 'user__head');
    head.append(main, open);

    const form = el('form', 'user__form');
    form.hidden = true;
    const input = el('input', 'user__input');
    Object.assign(input, { type: 'text', placeholder: 'סיסמה חדשה (6 תווים לפחות)', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
    input.setAttribute('aria-label', `סיסמה חדשה עבור ${u.name}`);
    const save = el('button', 'user__save', 'שמירה'), cancel = el('button', 'user__cancel', 'ביטול');
    save.type = 'submit'; cancel.type = 'button';
    const err = el('p', 'user__err'); err.hidden = true;
    form.append(input, save, cancel, err);

    const close = () => { form.hidden = true; open.hidden = false; input.value = ''; err.hidden = true; };
    open.addEventListener('click', () => { form.hidden = false; open.hidden = true; input.focus(); });
    cancel.addEventListener('click', close);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = input.value;
      err.hidden = true;
      if (password.length < 6) { err.textContent = 'הסיסמה חייבת להכיל לפחות 6 תווים'; err.hidden = false; return; }
      save.disabled = true;
      try {
        await store.adminSetPassword(u.id, password);
        close();
        toast(`הסיסמה של ${u.name} עודכנה`);
      } catch (ex) {
        err.textContent = ex.message; err.hidden = false;
      } finally { save.disabled = false; }
    });
    li.append(head, form);
    if (u.locked) {
      const lock = el('div', 'user__lock');
      const free = el('button', 'user__free', 'שחרור חסימה');
      free.type = 'button';
      lock.append(el('span', '', 'חסום: יותר מדי ניסיונות איפוס שגויים'), free);
      free.addEventListener('click', async () => {
        free.disabled = true;
        try {
          await store.adminUnlock(u.id);
          lock.remove();
          toast(`החסימה של ${u.name} שוחררה`);
        } catch (ex) { free.disabled = false; toast(ex.message); }
      });
      li.append(lock);
    }
    return li;
  }

  // ---------- מחשבון הבונוס ----------
  const bonusKey = () => `cc.bonus.${state.user?.id || 'anon'}`;
  const bonusLoad = () => { try { return JSON.parse(localStorage.getItem(bonusKey())) || {}; } catch { return {}; } };
  const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : 0; };
  const dec = (n, d = 1) => n.toLocaleString('en-US', { maximumFractionDigits: d });

  // ציון שלם בין 6 ל-10 הופך למקדם: 6 → 0.8, 7 → 0.9, 8 → 1, 9 → 1.1, 10 → 1.2.
  // שדה ריק נחשב 8. מחזיר null לכל ערך אחר (כולל חצאים).
  function factor(raw) {
    const text = String(raw).trim();
    if (!text) return 1;
    return /^(6|7|8|9|10)$/.test(text) ? (Number(text) + 2) / 10 : null;
  }

  // אחוז העמידה ביעד, קטוע לשתי ספרות כדי ש-99.999% לא יוצג כ-100%. התוספת הזעירה מנטרלת שגיאות עיגול.
  const attainment = (points, target, hours) => Math.floor(points / (target * hours) * 10000 + 1e-6) / 100;
  const excellence = (pct) => EXCELLENCE.find(([from]) => pct >= from)[1];

  function renderBonus(fill) {
    const saved = bonusLoad();
    if (fill) {
      $('#bonusTarget').value = saved.target || '';
      $('#bonusQuality').value = saved.quality || '';
      $('#bonusHours').value = saved.hours?.[state.month] || '';
    }
    const points = sum(salesOf(state.month));
    const target = num($('#bonusTarget').value), base = BONUS_WAGE;
    const quality = factor($('#bonusQuality').value);
    $('#bonusPts').textContent = fmt(points);
    $('#bonusSub').textContent = `הערכת התגמול ל${keyDate(state.month).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })}`;
    $('#bonusQualityK').textContent = quality === null ? '—' : dec(quality, 2);

    // בגיליון: בונוס = סכום קבוע × שעות × אחוז יעד × מקדם, ואחוז יעד = נקודות ÷ (שעות × יעד שעתי).
    // השעות מצטמצמות, ולכן: שווי נקודה = סכום קבוע × המקדמים ÷ יעד שעתי, ובונוס = נקודות × שווי נקודה.
    // השעות עדיין קובעות את אחוז היעד, וממנו את מקדם המצוינות. בלי שעות המקדם הוא 1.
    const hours = num($('#bonusHours').value), hourly = MIN_WAGE;
    const pct = target && hours ? attainment(points, target, hours) : null;
    const excel = pct === null ? 1 : excellence(pct);
    $('#bonusAttain').textContent = pct === null ? '—' : `${dec(pct, 2)}%`;
    $('#bonusExcel').textContent = pct === null ? '—' : dec(excel, 2);
    $('#bonusExcelNote').textContent = pct === null ? 'הזינו יעד ושעות כדי לחשב'
      : excel > 1 ? 'כפוף לאישור מנהל המוקד' : '';
    const problem = !target ? 'הזינו יעד שעתי כדי לחשב'
      : quality === null ? 'ציון איכות: מספר שלם בין 6 ל-10' : '';
    const point = problem ? null : base * quality * excel / target;
    // שכר הבסיס = שעות עבודה × שכר שעתי. מתווסף לבונוס רק כשהוזנו שעות.
    const bonus = point === null ? null : points * point, wage = hours * hourly;
    $('#bonusLabel').textContent = wage ? 'השכר הצפוי כולל בונוס' : 'התגמול הצפוי';
    $('#bonusPay').textContent = bonus === null ? '—' : `≈ ₪${dec(bonus + wage, 0)}`;
    $('#bonusPct').textContent = bonus === null ? problem
      : wage ? `בונוס ₪${dec(bonus, 0)} + שכר בסיס ₪${dec(wage, 0)}` : `נקודה אחת שווה ₪${point.toFixed(2)}`;
    $('#bonusCalc').textContent = bonus === null ? '' : `${fmt(points)} נקודות × ₪${point.toFixed(2)}`
      + (wage ? ` + ${dec(hours, 2)} שעות × ₪${dec(hourly, 2)}` : '');
    $('#bonusOnly').textContent = bonus === null ? '—' : `₪${dec(bonus, 0)}`;
    $('#bonusWageSum').textContent = wage ? `₪${dec(wage, 0)}` : '—';
    $('#bonusPoint').textContent = point === null ? '—' : `₪${point.toFixed(2)}`;
  }

  function saveBonus() {
    const saved = bonusLoad();
    saved.target = $('#bonusTarget').value.trim();
    saved.quality = $('#bonusQuality').value.trim();
    saved.hours = { ...saved.hours, [state.month]: $('#bonusHours').value.trim() };
    try { localStorage.setItem(bonusKey(), JSON.stringify(saved)); } catch { /* אחסון חסום */ }
    renderBonus(false);
  }

  // ---------- סימולטור הלוואה ----------
  // הנוסחאות פוענחו מגיליון הסימולטור ומשחזרות את כל התוצאות שלו:
  // החזר חודשי לפי שפיצר בריבית שנתית ÷ 12, וריבית גישור יומית (÷ 365) על הימים עד החיוב הראשון, פחות יום.
  function loanCalc(amount, rate, months, days) {
    const i = rate / 100 / 12;
    const pay = i ? amount * i / (1 - (1 + i) ** -months) : amount / months;
    const interest = pay * months - amount, bridge = amount * rate / 100 * days / 365;
    return { pay, interest, days, bridge, total: interest + bridge };
  }
  // מספר מתוך טקסט: פסיק מפריד אלפים בסכום, ונקודה עשרונית באחוזים. null כשהשדה ריק, NaN כשהוא לא תקין.
  function simNum(id, comma) {
    const text = $(id).value.replace(/[\s₪%]/g, '').replace(/,/g, comma);
    return !text ? null : /^(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
  }
  const money = (n) => `${n < 0 ? '-' : ''}₪${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const dateText = (y, m, d) => `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;

  function renderSim() {
    const now = new Date();
    $('#simToday').textContent = dateText(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const first = $('#simDate').value.split('-').map(Number);
    const picked = first.length === 3;
    $('#simDateText').textContent = picked ? dateText(...first) : 'בחירת תאריך';
    $('#simDateText').classList.toggle('is-empty', !picked);

    const amount = simNum('#simAmount', ''), months = simNum('#simMonths', '');
    const rate = simNum('#simRate', '.'), rate2 = simNum('#simRate2', '.');
    // הפרש בימי לוח שנה, ב-UTC כדי ששעון קיץ לא ישנה את הספירה
    const days = picked ? Math.round((Date.UTC(first[0], first[1] - 1, first[2])
      - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5) - 1 : null;
    const bad = (n) => n !== null && !(n >= 0);
    const problem = amount !== null && !(amount > 0) ? 'סכום ההלוואה לא תקין'
      : months !== null && !(Number.isInteger(months) && months > 0) ? 'מספר החודשים צריך להיות מספר שלם'
        : bad(rate) || bad(rate2) || rate > 100 || rate2 > 100 ? 'הריבית צריכה להיות בין 0 ל-100'
          : picked && days < 0 ? 'מועד החיוב הראשון צריך להיות אחרי היום'
            : [amount, months, rate, days].includes(null) ? 'מלאו את כל השדות כדי לחשב' : '';
    $('#simProblem').textContent = problem;
    $('#simProblem').hidden = !problem;
    $('#simResult').hidden = !!problem;
    if (problem) return;

    const a = loanCalc(amount, rate, months, days), b = rate2 === null ? null : loanCalc(amount, rate2, months, days);
    $('#simDiff').hidden = $('#simHead2').hidden = !b;
    $('#simHead1').textContent = `${dec(rate, 3)}%`;
    if (b) {
      $('#simHead2').textContent = `${dec(rate2, 3)}%`;
      $('#simDiffTotal').textContent = money(a.total - b.total);
      $('#simDiffMonth').textContent = money((a.total - b.total) / months);
    }
    const rows = [['החזר חודשי', 'pay'], ['ריבית ללא גישור', 'interest'], ['ימי גישור', 'days'], ['ריבית גישור', 'bridge'], ['סה״כ ריבית כולל גישור', 'total']];
    const show = (r, key) => (key === 'days' ? String(r.days) : money(r[key]));
    $('#simRows').innerHTML = rows.map(([label, key]) =>
      `<tr${key === 'total' ? ' class="is-total"' : ''}><th scope="row">${label}</th><td>${show(a, key)}</td>${b ? `<td>${show(b, key)}</td>` : ''}</tr>`).join('');
  }

  function openSim() {
    const now = new Date(), next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    $('#simDate').min = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
    renderSim();
    $('#simDialog').hidden = false;
    document.documentElement.classList.add('is-locked'); // שהמסך שמאחור לא ייגלל
  }
  function closeSim() {
    $('#simDialog').hidden = true;
    document.documentElement.classList.remove('is-locked');
    document.activeElement?.blur();
  }

  const liveCards = () => Object.entries(CARDS).filter(([, c]) => !c.until || Date.now() < c.until);
  function buildCards() {
    $('#home').innerHTML = liveCards().map(([type, c]) => `
      <div class="card card--${type}" role="button" tabindex="0" data-type="${type}">
        <span class="card__face">
          <svg class="card__art" viewBox="0 0 400 194" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 0H212C150 60 92 94 0 108Z" fill="#fff" opacity=".06"/>
            <path d="M0 112C130 92 230 128 400 58V194H0Z" fill="#000" opacity=".13"/>
            <path d="M216 0C152 62 94 96 0 110" fill="none" stroke="#e8cf8a" stroke-width="1.2" opacity=".85" vector-effect="non-scaling-stroke"/>
          </svg>
          <span class="card__content">
          <span class="card__plus"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg></span>
          <span class="card__title">${c.label}</span>
          <span class="card__pts"><b></b> נקודות</span>
          <svg class="card__chip" viewBox="0 0 52 40" aria-hidden="true">
            <defs><linearGradient id="g-${type}" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#f6e3a1"/><stop offset=".5" stop-color="#d9b256"/><stop offset="1" stop-color="#f1d788"/>
            </linearGradient></defs>
            <rect x="1" y="1" width="50" height="38" rx="7" fill="url(#g-${type})" stroke="#a8842f"/>
            <path d="M1 14h15M1 26h15M36 14h15M36 26h15M16 1v38M36 1v38M16 20h20" fill="none" stroke="#a8842f" stroke-width="1.2"/>
          </svg>
          <span class="card__num"><span>0000</span><span>0000</span><span>0000</span><span>${c.serial}</span></span>
          <span class="card__name">ISRAEL ISRAELI</span>
          </span>
          <span class="card__quiz"></span>
        </span>
      </div>`).join('');
  }

  function buildLoans() {
    $('#loans').innerHTML = Object.entries(LOANS).map(([type, l]) => `
      <button type="button" class="loan card--${type}" data-type="${type}">
        <span class="loan__top">
          <span class="loan__plus"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg></span>
          ${l.group ? `<span class="loan__group">${l.group}</span>` : ''}
        </span>
        <span class="loan__name">${l.name}</span>
        <span class="loan__pts"><b></b> נקודות</span>
      </button>`).join('');
  }

  // ---------- נקודות אישיות ----------
  const pointsOf = (key) => state.points[key] ?? DEFAULTS[key];

  // מעדכן את המספרים על הכרטיסים וההלוואות בלי לבנות אותם מחדש, כדי לא לבטל שאלות פתוחות
  function applyPoints(points) {
    state.points = cleanPoints(points);
    document.querySelectorAll('.card[data-type], .loan[data-type]').forEach((el) => {
      const type = el.dataset.type;
      el.querySelector('.card__pts b, .loan__pts b').textContent = pointsOf(type);
      el.setAttribute('aria-label', `הוספת מכירה: ${ITEMS[type].label}, ${pointsOf(type)} נקודות`);
    });
  }

  function buildPoints() {
    const rows = {
      cards: [...liveCards().map(([k, c]) => [k, c.label]),
        ...Object.entries(QUESTIONS).map(([k, q]) => [k, `תוספת: ${q.text.replace('?', '')}`])],
      loans: Object.entries(LOANS).map(([k, l]) => [k, l.label]),
    };
    document.querySelectorAll('[data-points]').forEach((form) => {
      form.querySelector('.prow').innerHTML = rows[form.dataset.points].map(([k, label]) =>
        `<label><span>${label}</span><input type="text" inputmode="numeric" maxlength="4" autocomplete="off" dir="ltr" data-key="${k}"></label>`).join('');
    });
  }
  // dataset.was הוא הערך שהוצג: רק שדה ששונה ממנו נשמר. keepEdited לא נוגע בשדות שכבר נערכו.
  function fillPoints(keepEdited) {
    document.querySelectorAll('[data-points] input').forEach((i) => {
      if (keepEdited && i.value !== i.dataset.was) return;
      i.value = i.dataset.was = pointsOf(i.dataset.key);
    });
    if (keepEdited) return;
    document.querySelectorAll('[data-points] .auth__error').forEach((e) => { e.hidden = true; });
  }

  async function submitPoints(e) {
    e.preventDefault();
    const form = e.currentTarget, err = form.querySelector('.auth__error'), btn = form.querySelector('[type="submit"]');
    const user = state.user.id, edited = {};
    if (btn.disabled) return;
    err.hidden = true;
    try {
      for (const i of form.querySelectorAll('input')) {
        const text = i.value.trim(), n = Number(text);
        if (!/^\d+$/.test(text) || n < minPoints(i.dataset.key)) {
          i.focus();
          throw new Error(`${i.previousElementSibling.textContent}: צריך מספר שלם, ${minPoints(i.dataset.key)} ומעלה`);
        }
        if (text !== i.dataset.was) edited[i.dataset.key] = n;
      }
      btn.disabled = true;
      // יוצאים מהערכים העדכניים בשרת, כדי לא לדרוס שינוי שנשמר במכשיר אחר
      const latest = cleanPoints(await store.points());
      if (state.user?.id !== user) return;
      const points = cleanPoints({ ...latest, ...edited });
      await store.savePoints(points);
      if (state.user?.id !== user) return;
      applyPoints(points);
      form.querySelectorAll('input').forEach((i) => { i.value = i.dataset.was = pointsOf(i.dataset.key); });
      fillPoints(true);
      toast('הנקודות עודכנו');
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
    } finally { btn.disabled = false; }
  }

  // ---------- הוספת נקודות ידנית ----------
  const isoDay = (d) => dayKey(d.getTime());
  function renderEntryDate() {
    const v = $('#entryDate').value;
    $('#entryDateText').textContent = v ? dateText(...v.split('-').map(Number)) : 'בחירת תאריך';
    $('#entryDateText').classList.toggle('is-empty', !v);
  }
  function openEntry() {
    const now = new Date(), min = new Date(now.getFullYear() - 1, now.getMonth(), 1);
    $('#entryPoints').value = '';
    $('#entryError').hidden = true;
    $('#entryDate').max = isoDay(now);
    $('#entryDate').min = isoDay(min);
    // בחודש הנוכחי ברירת המחדל היא היום, ובחודש קודם היא היום הראשון שלו
    $('#entryDate').value = state.month === monthKey(now) ? isoDay(now) : `${state.month}-01`;
    renderEntryDate();
    $('#entryDialog').hidden = false;
    document.documentElement.classList.add('is-locked');
    $('#entryPoints').focus();
  }
  function closeEntry() {
    if ($('#entryDialog').hidden) return;
    $('#entryDialog').hidden = true;
    document.documentElement.classList.remove('is-locked');
    document.activeElement?.blur();
  }
  async function submitEntry(e) {
    e.preventDefault();
    const err = $('#entryError'), btn = $('#entrySubmit'), user = state.user.id;
    const text = $('#entryPoints').value.replace(/[\s,]/g, ''), points = Number(text), day = $('#entryDate').value;
    if (btn.disabled) return;
    err.hidden = true;
    try {
      if (!/^\d+$/.test(text) || points < 1 || points > ENTRY_MAX) throw new Error(`מספר הנקודות צריך להיות מספר שלם, מ-1 עד ${fmt(ENTRY_MAX)}`);
      const now = new Date(), [y, m, d] = day.split('-').map(Number);
      if (!day) throw new Error('בחרו תאריך');
      if (day > isoDay(now)) throw new Error('אי אפשר לבחור תאריך עתידי');
      if (day < $('#entryDate').min) throw new Error('אפשר לבחור תאריך עד שנה אחורה');
      btn.disabled = true;
      const sale = await store.add(ENTRY, points, [], day === isoDay(now) ? undefined : new Date(y, m - 1, d, 12).getTime());
      if (state.user?.id !== user) return;
      const key = monthKey(new Date(sale.at));
      closeEntry();
      if (state.cache.has(key)) {
        // רענון שרץ במקביל אולי כבר הביא את הרשומה מהשרת
        const list = salesOf(key).filter((s) => s.id !== sale.id);
        state.cache.set(key, [...list, { ...sale, savedAt: performance.now() }].sort((a, b) => b.at - a.at));
      } else await loadMonth(key).catch(() => {});
      state.month = key;
      if (key < state.firstMonth) state.firstMonth = key;
      render();
      toast(`נוספו ${fmt(points)} נקודות`, { label: 'ביטול', run: () => {
        const mine = salesOf(key).find((s) => s.id === sale.id);
        if (mine) removeSale(mine);
      } });
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
    } finally { btn.disabled = false; }
  }

  // המסך האחרון (כרטיסים או הלוואות) נשמר במכשיר לכל משתמש בנפרד, ונפתח שוב בכניסה הבאה
  const kindKey = () => `cc.kind.${state.user?.id || 'anon'}`;
  function loadKind() {
    try { return localStorage.getItem(kindKey()) === 'loans' ? 'loans' : 'cards'; } catch { return 'cards'; }
  }
  function setKind(kind) {
    state.kind = kind;
    try { localStorage.setItem(kindKey(), kind); } catch { /* אחסון חסום */ }
    render();
  }

  // מחליף את תוכן הכרטיס בשאלות; המכירה נרשמת רק אחרי התשובה האחרונה
  let asking = null; // הכרטיס שמציג שאלות כרגע, ואיך לבטל אותו
  let skipTapUntil = 0;
  function startQuiz(card) {
    const type = card.dataset.type, quiz = card.querySelector('.card__quiz'), yes = [];
    let left = CARDS[type].ask.length;
    const openedAt = performance.now();
    quiz.innerHTML = CARDS[type].ask.map((k) => `
      <span class="q" data-q="${k}">
        <span class="q__text">${QUESTIONS[k].text}</span>
        <button type="button" class="q__btn q__btn--yes" data-a="yes">כן</button>
        <button type="button" class="q__btn q__btn--no" data-a="no">לא</button>
      </span>`).join('');
    card.classList.add('is-asking');
    asking = { card, cancel() {
      asking = null;
      quiz.onclick = null;
      quiz.textContent = '';
      card.classList.remove('is-asking');
    } };
    quiz.onclick = (e) => {
      const btn = e.target.closest('.q__btn'), row = btn?.closest('.q');
      if (!btn || row.classList.contains('is-done') || performance.now() - openedAt < TAP_GUARD) return;
      row.classList.add('is-done');
      btn.classList.add('is-picked');
      if (btn.dataset.a === 'yes') yes.push(row.dataset.q);
      setTimeout(() => row.classList.add('is-gone'), 320);
      if (--left === 0) {
        asking = null; // כל השאלות נענו, המכירה כבר בדרך ואי אפשר לבטל
        setTimeout(() => {
          card.classList.remove('is-asking');
          card.restUntil = performance.now() + CARD_REST;
          quiz.textContent = '';
          addSale(type, card, yes);
        }, 650);
      }
    };
  }

  let toastTimer;
  function toast(text, action) {
    const el = $('#toast');
    el.textContent = text;
    if (action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = action.label;
      b.addEventListener('click', () => { el.hidden = true; action.run(); });
      el.append(b);
    }
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, action ? 5000 : 3500);
  }

  /* ================= פעולות ================= */

  async function addSale(type, cardEl, extras) {
    const card = ITEMS[type], now = monthKey(new Date());
    const points = extras.reduce((n, k) => n + pointsOf(k), pointsOf(type));
    state.month = now; // מכירה חדשה תמיד נרשמת לחודש הנוכחי
    const sale = { id: 'tmp-' + Date.now(), type, points, extras, at: Date.now(), pending: true };
    salesOf(now).unshift(sale);
    cardEl.classList.remove('added'); void cardEl.offsetWidth; cardEl.classList.add('added');
    render();
    try {
      Object.assign(sale, await store.add(type, points, extras), { pending: false, savedAt: performance.now() });
      // אם רענון הספיק להביא את אותה מכירה מהשרת, משאירים רק עותק אחד
      const list = salesOf(now), twin = list.findIndex((s) => s !== sale && s.id === sale.id);
      if (twin >= 0) list.splice(twin, 1);
      if (!list.includes(sale)) list.unshift(sale);
      render();
      toast(`נוסף ${card.label} · ${points} נקודות`, { label: 'ביטול', run: () => removeSale(sale) });
    } catch (e) {
      drop(sale); render(); toast(e.message);
    }
  }

  function drop(sale) {
    const list = salesOf(monthKey(new Date(sale.at)));
    const i = list.indexOf(sale);
    if (i >= 0) list.splice(i, 1);
    return i;
  }

  async function removeSale(sale) {
    const list = salesOf(monthKey(new Date(sale.at)));
    const i = drop(sale);
    if (i < 0) return;
    state.removed.add(sale.id);
    render();
    try {
      await store.remove(sale.id);
      toast(sale.type === ENTRY ? 'הנקודות נמחקו' : 'המכירה נמחקה');
    } catch (e) {
      state.removed.delete(sale.id);
      const now = salesOf(monthKey(new Date(sale.at)));
      if (!now.includes(sale)) now.splice(Math.min(i, now.length), 0, sale);
      render(); toast(e.message);
    }
  }

  /* ================= התחברות ================= */

  let authMode = 'login';
  function setAuthMode(mode) {
    authMode = mode;
    document.querySelectorAll('[data-auth]').forEach((b) =>
      b.classList.toggle('is-active', b.dataset.auth === mode));
    const reset = mode === 'reset';
    $('#authSubmit').textContent = reset ? 'איפוס סיסמה' : mode === 'login' ? 'כניסה' : 'יצירת חשבון';
    $('#password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    $('#authTabs').hidden = reset;
    $('#resetCodeField').hidden = !reset;
    $('#passwordLabel').textContent = reset ? 'סיסמה חדשה' : 'סיסמה';
    $('#authSub').textContent = reset ? 'איפוס סיסמה' : 'סופרים כרטיסים, צוברים נקודות';
    $('#forgotLink').textContent = reset ? 'חזרה לכניסה' : 'שכחתי סיסמה';
    $('#forgotLink').hidden = store.local;
    $('#authError').hidden = true;
  }

  async function submitAuth(e) {
    e.preventDefault();
    const name = $('#username').value, password = $('#password').value;
    const err = $('#authError'), btn = $('#authSubmit');
    err.hidden = true;
    try {
      if (!/^[\p{L}\p{N} ._-]{2,16}$/u.test(name.trim())) throw new Error('שם משתמש: 2 עד 16 אותיות או ספרות');
      if (password.length < 6) throw new Error('הסיסמה חייבת להכיל לפחות 6 תווים');
      btn.disabled = true;
      if (authMode === 'reset') {
        const code = $('#resetCode').value.replace(/\D/g, '');
        if (code.length !== 6) throw new Error('קוד השחזור הוא 6 ספרות');
        await store.resetWithCode(name, code, password);
        enter(await store.signIn(name, password));
        toast('הסיסמה אופסה');
        $('#resetCode').value = '';
        setAuthMode('login');
      } else {
        enter(await (authMode === 'login' ? store.signIn(name, password) : store.signUp(name, password)));
      }
      $('#password').value = '';
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
    } finally { btn.disabled = false; }
  }

  function enter(user) {
    state.user = user;
    state.admin = false;
    state.recovery = null;
    state.cache.clear();
    state.removed.clear();
    state.confirm = null;
    state.view = 'home';
    state.kind = loadKind();
    applyPoints(user.points);
    fillPoints();
    // הנקודות אולי עודכנו במכשיר אחר מאז הכניסה האחרונה כאן
    const known = state.points;
    store.points().then((points) => {
      if (state.user?.id !== user.id || state.points !== known) return; // נשמר עדכון חדש יותר בינתיים
      applyPoints(points);
      fillPoints(state.view === 'account');
    }).catch(() => {});
    state.month = monthKey(new Date());
    $('#userName').textContent = user.name;
    $('#auth').hidden = true;
    $('#app').hidden = false;
    render();
    refresh(true);
    // קוד השחזור: מי שעוד לא ראה אותו מקבל חלון שחייבים לאשר
    store.recovery().then((r) => {
      if (state.user?.id !== user.id) return;
      state.recovery = r;
      render();
      if (r && !r.seen) $('#codeDialog').hidden = false;
    }).catch(() => {});
    // הלשונית מוצגת רק אחרי שהשרת אישר שהמשתמש המחובר הוא אדמין
    store.isAdmin().then((ok) => {
      if (state.user?.id !== user.id) return;
      state.admin = ok;
      render();
    }).catch(() => {});
  }

  function showAuth() {
    state.user = null;
    state.admin = false;
    state.recovery = null;
    state.view = 'home';
    $('#codeDialog').hidden = true;
    closeMonths();
    closeSim();
    closeEntry();
    applyPoints({});
    document.querySelectorAll('.points').forEach((d) => { d.open = false; });
    document.querySelectorAll('#simDialog input').forEach((i) => { i.value = ''; });
    $('#passwordForm').reset();
    $('#adminList').replaceChildren();
    $('#app').hidden = true;
    $('#auth').hidden = false;
    $('#localNote').hidden = !store.local;
  }

  /* ================= אתחול ================= */

  buildCards();
  buildLoans();
  buildPoints();
  applyPoints({});
  setAuthMode('login');

  // נגיעה בכל מקום מחוץ לכרטיס שמציג שאלות מבטלת אותן, בלי לרשום מכירה
  document.addEventListener('pointerdown', (e) => {
    if (!asking || asking.card.contains(e.target)) return;
    asking.cancel();
    skipTapUntil = performance.now() + 500; // שהנגיעה המבטלת לא תפעיל כרטיס אחר
  }, true);

  $('#home').addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (performance.now() < skipTapUntil) return;
    if (!card || card.classList.contains('is-asking') || performance.now() < (card.restUntil || 0)) return;
    if (CARDS[card.dataset.type].ask.length) return startQuiz(card);
    card.restUntil = performance.now() + CARD_REST;
    addSale(card.dataset.type, card, []);
  });
  $('#home').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('card')) {
      e.preventDefault();
      e.target.click();
    }
  });
  $('#loans').addEventListener('click', (e) => {
    const loan = e.target.closest('.loan');
    if (!loan || performance.now() < (loan.restUntil || 0)) return;
    loan.restUntil = performance.now() + CARD_REST;
    addSale(loan.dataset.type, loan, []);
  });
  document.querySelectorAll('[data-kind]').forEach((b) =>
    b.addEventListener('click', () => setKind(b.dataset.kind)));
  document.querySelectorAll('[data-view]').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.view === 'admin' && !state.admin) return;
      state.view = b.dataset.view;
      if (state.view === 'account') fillPoints();
      render();
      if (state.view === 'admin') loadAdmin();
    }));
  document.querySelector('[data-view="bonus"]').hidden = !BONUS_ENABLED;
  ['#bonusTarget', '#bonusQuality', '#bonusHours'].forEach((id) => $(id).addEventListener('input', saveBonus));
  // מספרים נכתבים משמאל לימין; בכל נגיעה בשדה הסמן קופץ לסוף המספר, כדי שמחיקה תעבוד מיד
  ['#bonusTarget', '#bonusQuality', '#bonusHours'].forEach((id) => {
    const input = $(id), toEnd = () => input.setSelectionRange(input.value.length, input.value.length);
    input.dir = 'ltr';
    input.addEventListener('focus', () => setTimeout(toEnd));
    input.addEventListener('click', toEnd);
  });
  document.querySelectorAll('[data-auth]').forEach((b) =>
    b.addEventListener('click', () => setAuthMode(b.dataset.auth)));
  $('#authForm').addEventListener('submit', submitAuth);
  $('#forgotLink').addEventListener('click', () => setAuthMode(authMode === 'reset' ? 'login' : 'reset'));
  $('#passwordForm').addEventListener('submit', submitPassword);
  document.querySelectorAll('.eye').forEach((b) => b.addEventListener('click', () => {
    const input = b.parentElement.querySelector('input');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    b.setAttribute('aria-pressed', String(show));
    b.setAttribute('aria-label', show ? 'הסתרת הסיסמה' : 'הצגת הסיסמה');
  }));
  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyCode(b)));
  $('#codeDialogOk').addEventListener('click', () => {
    $('#codeDialog').hidden = true;
    if (state.recovery) state.recovery.seen = true;
    store.recoverySeen().catch(() => {});
  });
  $('#month').addEventListener('click', () => {
    $('#monthSheet').hidden = false;
    $('#monthList .is-current')?.scrollIntoView({ block: 'center' });
  });
  $('#monthSheet').addEventListener('click', async (e) => {
    const btn = e.target.closest('.sheet__item');
    if (!btn) { if (!e.target.closest('.sheet')) closeMonths(); return; }
    closeMonths();
    if (btn.dataset.month === state.month) return;
    state.month = btn.dataset.month;
    try { await loadMonth(state.month); } catch (ex) { toast(ex.message); }
    render();
  });
  document.querySelectorAll('[data-points]').forEach((form) => {
    form.addEventListener('submit', submitPoints);
    form.querySelector('[data-reset]').addEventListener('click', () =>
      form.querySelectorAll('input').forEach((i) => { i.value = DEFAULTS[i.dataset.key]; }));
  });
  $('#entryOpen').addEventListener('click', openEntry);
  $('#entryForm').addEventListener('submit', submitEntry);
  $('#entryDate').addEventListener('input', renderEntryDate);
  $('#entryDialog').addEventListener('click', (e) => {
    if (e.target.closest('.sim__close') || !e.target.closest('.dialog')) closeEntry();
  });
  $('#simOpen').addEventListener('click', openSim);
  $('#simDialog').addEventListener('click', (e) => {
    if (e.target.closest('#simClose') || !e.target.closest('.dialog')) closeSim(); // איקס או נגיעה ברקע
  });
  $('#simDialog').addEventListener('input', renderSim);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#simDialog').hidden) closeSim();
    closeEntry();
  });
  // נגיעה בשדה מסמנת את כל המספר, כדי שהקלדה או מחיקה יחליפו אותו מיד
  document.querySelectorAll('#simDialog .sfield input[type="text"], [data-points] input').forEach((i) =>
    i.addEventListener('focus', () => setTimeout(() => {
      if (document.activeElement === i) i.select(); // אחרי מעבר מהיר לשדה אחר, select היה מחזיר את הסמן לכאן
    })));
  $('#simAmount').addEventListener('change', () => {
    const n = simNum('#simAmount', '');
    if (n > 0) $('#simAmount').value = dec(n, 2);
  });
  ['#simDate', '#entryDate'].forEach((id) => $(id).addEventListener('click', () => {
    try { $(id).showPicker(); } catch { /* הדפדפן פותח לבד */ }
  }));
  $('#logout').addEventListener('click', () => { $('#logoutDialog').hidden = false; });
  $('#logoutDialog').addEventListener('click', async (e) => {
    const ok = e.target.closest('#logoutOk');
    if (!ok && !e.target.closest('#logoutCancel') && e.target.closest('.dialog')) return;
    $('#logoutDialog').hidden = true; // ביטול, נגיעה ברקע או יציאה
    if (!ok) return;
    await store.signOut();
    showAuth();
  });
  // חזרה לאפליקציה (או מעבר יום/חודש) – רענון נתונים
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.user) refresh(true);
  });

  store.current().then((u) => (u ? enter(u) : showAuth())).catch(showAuth);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
