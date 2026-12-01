'use strict';
// Nutrition coach · the whole client. Talks to one endpoint (window.COACH_API, or /api on the dev server).

const API = window.COACH_API || '/api';
const SHORTCUT = 'CoachSync';
const root = document.getElementById('root');
const st = { session: null, data: null, tab: 'today', sending: false, image: null, local: [], loadedAt: 0, ob: null };
try { st.session = localStorage.getItem('coach_session'); } catch {}

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const dayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return dayStr(d); };
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const kg1 = (n) => (Math.round(Number(n) * 10) / 10).toFixed(1).replace(/\.0$/, '');
const rich = (s) => esc(s).replace(/^#+\s*/gm, '').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

function setSession(token) {
  st.session = token;
  try { token ? localStorage.setItem('coach_session', token) : localStorage.removeItem('coach_session'); } catch {}
}

async function api(action, payload = {}) {
  let r;
  try {
    r = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(st.session ? { 'X-Coach-Session': st.session } : {}) },
      body: JSON.stringify({ action, today: dayStr(), ...payload }),
    });
  } catch {
    throw new Error('אין חיבור לשרת. בדקי את האינטרנט ונסי שוב.');
  }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.error === 'unauthorized') {
    setSession(null);
    showLock();
    throw new Error('נדרשת כניסה מחדש');
  }
  if (!r.ok) throw Object.assign(new Error(j.message || 'משהו השתבש, נסי שוב.'), { code: j.error });
  return j;
}

let toastTimer;
function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2600);
}

const ICON = {
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.6A7.5 7.5 0 1 1 20 11.5z"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19h16M6 15l4-4 3 3 5-6"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  cam: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

// ---------- boot ----------
async function boot() {
  if (!st.session) return showLock();
  root.innerHTML = '<div class="center"><div class="grow"></div><p class="muted" style="text-align:center">טוען…</p><div class="grow"></div></div>';
  try {
    await loadState();
  } catch (e) {
    if (!st.session) return;
    root.innerHTML = `<div class="center"><div class="grow"></div><p style="text-align:center">${esc(e.message)}</p><br><button class="btn" data-act="reload">לנסות שוב</button><div class="grow"></div></div>`;
    return;
  }
  st.data.profile ? showApp() : showOnboard();
}

async function loadState() {
  st.data = await api('state');
  st.loadedAt = Date.now();
}

// ---------- lock ----------
async function showLock() {
  root.innerHTML = '<div class="center"><div class="grow"></div><p class="muted" style="text-align:center">טוען…</p><div class="grow"></div></div>';
  let configured;
  try {
    configured = (await api('status')).configured;
  } catch (e) {
    root.innerHTML = `<div class="center"><div class="grow"></div><p style="text-align:center">${esc(e.message)}</p><br><button class="btn" data-act="reload">לנסות שוב</button><div class="grow"></div></div>`;
    return;
  }
  root.innerHTML = `
    <form class="center" id="lock" autocomplete="off">
      <div class="grow"></div>
      <h1>ויקטור</h1>
      <p class="lead">${configured ? 'הקלידי את קוד הכניסה שלך.' : 'בחרי קוד כניסה. הוא נועל את האפליקציה ואת הנתונים שלך, ותצטרכי אותו רק כשנכנסים ממכשיר חדש.'}</p>
      <label class="field"><span>קוד כניסה${configured ? '' : ' (6 תווים לפחות)'}</span>
        <input id="code" type="password" autocomplete="${configured ? 'current-password' : 'new-password'}" required minlength="6"></label>
      ${configured ? '' : '<label class="field"><span>שוב, לאימות</span><input id="code2" type="password" autocomplete="new-password" required minlength="6"></label>'}
      <div class="err" id="err"></div>
      <button class="btn" type="submit">${configured ? 'כניסה' : 'שמירה וכניסה'}</button>
      <div class="grow"></div>
    </form>`;
  $('#lock').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const code = $('#code').value, btn = $('#lock .btn'), err = $('#err');
    if (!configured && code !== $('#code2').value) { err.textContent = 'שני הקודים לא זהים.'; return; }
    btn.disabled = true; err.textContent = '';
    try {
      const res = await api(configured ? 'login' : 'setup', { code });
      setSession(res.session);
      boot();
    } catch (e) {
      err.textContent = e.message; btn.disabled = false;
    }
  });
}

// ---------- plan maths ----------
const ACTIVITY = [
  ['sedentary', 'רוב היום בישיבה', 'משרד, מחשב, מעט הליכה', 1.2],
  ['light', 'הרבה על הרגליים', 'עמידה והליכה במשך היום', 1.375],
  ['moderate', 'פעילה', 'עבודה פיזית, או 3 עד 5 אימונים בשבוע', 1.55],
  ['high', 'פעילה מאוד', 'עבודה פיזית קשה וגם אימונים', 1.725],
];

function calcPlan(o) {
  const w = +o.weight_kg, h = +o.height_cm, target = +o.target, age = new Date().getFullYear() - +o.birth_year;
  const bmr = 10 * w + 6.25 * h - 5 * age + (o.sex === 'm' ? 5 : -161);
  const tdee = bmr * (ACTIVITY.find((a) => a[0] === o.activity)?.[3] || 1.375);
  const floor = o.sex === 'm' ? 1500 : 1200;
  let rate = Math.min(+o.rate, w * 0.01);
  if (target >= w || o.condition === 'pregnant') rate = 0;
  if (o.condition === 'nursing') rate = Math.min(rate, 0.25);
  let kcal = Math.max(floor, tdee - (rate * 7700) / 7);
  kcal = Math.round(kcal / 10) * 10;
  const actual = Math.max(0, ((tdee - kcal) * 7) / 7700);
  const clipped = rate > 0 && actual < rate - 0.05;
  const protein = Math.min(160, Math.max(70, Math.round((1.6 * Math.min(w, Math.max(target, 22 * (h / 100) ** 2))) / 5) * 5));
  const weeks = actual > 0.05 && target < w ? Math.ceil((w - target) / actual) : null;
  return {
    kcal_target: kcal, protein_target: protein, target_weight_kg: target, weekly_rate_kg: Math.round(actual * 100) / 100,
    tdee: Math.round(tdee), bmr: Math.round(bmr), floor, weeks, clipped,
  };
}

// ---------- onboarding ----------
async function showOnboard(editing = false) {
  const p = st.data?.profile, pl = st.data?.plan;
  const lastW = st.data?.weights?.length ? st.data.weights[st.data.weights.length - 1].kg : null;
  // On first run, start from what is already known about her (kept in the database, not in this code).
  let pre = {};
  if (!editing) { try { pre = (await api('prefill')).prefill || {}; } catch {} }
  st.ob = {
    step: 0, editing,
    name: p?.name || pre.name || '', sex: p?.sex || pre.sex || 'f', birth_year: p?.birth_year || pre.birth_year || '',
    height_cm: p?.height_cm || pre.height_cm || '', weight_kg: lastW || p?.weight_kg || pre.weight_kg || '',
    target: pl?.target_weight_kg || pre.target || '', rate: 0.5,
    activity: p?.activity || pre.activity || 'light', condition: p?.condition || pre.condition || 'none', prefs: p?.prefs || pre.prefs || '',
    kcal: pl?.kcal_target || pre.kcal || '', protein: pl?.protein_target || pre.protein || '',
    fri: pl?.fri_kcal || pre.fri || '', sat: pl?.sat_kcal || pre.sat || '',
  };
  renderOnboard();
}

function renderOnboard(error = '', into = root) {
  const o = st.ob;
  const dots = [0, 1, 2, 3].map((i) => `<i class="${i <= o.step ? 'on' : ''}"></i>`).join('');
  let body = '';
  if (o.step === 0) {
    body = `
      <h1>${o.editing ? 'עדכון פרטים' : 'נעים להכיר'}</h1>
      <p class="lead">כמה פרטים, ומהם נבנית התוכנית שלך.</p>
      <label class="field"><span>איך קוראים לך?</span><input data-f="name" value="${esc(o.name)}" autocomplete="given-name"></label>
      <div class="field"><span>מין (לחישוב חילוף החומרים)</span>
        <div class="seg"><button type="button" data-set="sex" data-v="f" class="${o.sex === 'f' ? 'on' : ''}">אישה</button><button type="button" data-set="sex" data-v="m" class="${o.sex === 'm' ? 'on' : ''}">גבר</button></div></div>
      <div class="row">
        <label class="field"><span>שנת לידה</span><input data-f="birth_year" inputmode="numeric" placeholder="1990" value="${esc(o.birth_year)}"></label>
        <label class="field"><span>גובה (ס״מ)</span><input data-f="height_cm" inputmode="decimal" placeholder="165" value="${esc(o.height_cm)}"></label>
      </div>
      <label class="field"><span>משקל היום (ק״ג)</span><input data-f="weight_kg" inputmode="decimal" placeholder="72.5" value="${esc(o.weight_kg)}"></label>`;
  } else if (o.step === 1) {
    const rates = [[0.25, 'עדין'], [0.5, 'מאוזן'], [0.75, 'מהיר']];
    body = `
      <h1>לאן הולכים</h1>
      <p class="lead">יעד שאפשר להגיע אליו ולהישאר בו.</p>
      <label class="field"><span>משקל יעד (ק״ג)</span><input data-f="target" inputmode="decimal" placeholder="64" value="${esc(o.target)}"></label>
      <div class="field"><span>קצב ירידה</span>
        <div class="seg">${rates.map(([v, t]) => `<button type="button" data-set="rate" data-v="${v}" class="${+o.rate === v ? 'on' : ''}">${t}<br><small>${v} ק״ג לשבוע</small></button>`).join('')}</div></div>
      <div class="note">מאוזן הוא הקצב שרוב האנשים מצליחים להתמיד בו. אפשר לשנות בכל רגע בשיחה עם ויקטור.</div>`;
  } else if (o.step === 2) {
    const conds = [['none', 'אין'], ['pregnant', 'הריון'], ['nursing', 'הנקה'], ['medical', 'מצב רפואי או תרופות קבועות']];
    body = `
      <h1>איך נראה היום שלך</h1>
      <div class="field"><span>רמת פעילות ביום רגיל</span>
        ${ACTIVITY.map(([k, t, d]) => `<button type="button" class="opt ${o.activity === k ? 'on' : ''}" data-set="activity" data-v="${k}"><b>${t}</b><small>${d}</small></button>`).join('')}</div>
      <label class="field"><span>משהו שצריך לדעת?</span>
        <select data-f="condition">${conds.map(([k, t]) => `<option value="${k}" ${o.condition === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>העדפות ואילוצים (לא חובה)</span>
        <textarea data-f="prefs" rows="3" placeholder="למשל: כשר, לא אוהבת דגים, עובדת עד מאוחר, חולשה למתוק בערב">${esc(o.prefs)}</textarea></label>`;
  } else {
    const pl = calcPlan(o);
    // The numbers follow the formula until she types her own.
    if (!o.kcal || +o.kcal === o.autoKcal) o.kcal = pl.kcal_target;
    if (!o.protein || +o.protein === o.autoProtein) o.protein = pl.protein_target;
    o.autoKcal = pl.kcal_target; o.autoProtein = pl.protein_target;
    const own = +o.kcal !== pl.kcal_target;
    const rate = Math.max(0, ((pl.tdee - o.kcal) * 7) / 7700);
    const weeks = rate > 0.05 && o.target < o.weight_kg ? Math.ceil((o.weight_kg - o.target) / rate) : null;
    const notes = [];
    if (weeks) {
      const end = new Date(); end.setDate(end.getDate() + weeks * 7);
      notes.push(`<div class="note">בקצב הזה מגיעים ל ${kg1(o.target)} ק״ג בעוד כ ${weeks} שבועות, בסביבות ${end.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })}. בפועל הקצב מאט עם הזמן.</div>`);
    }
    if (own) notes.push(`<div class="note">לפי החישוב, הקצב שבחרת מתאים ליעד של ${fmt(pl.kcal_target)} קלוריות. המספר שלמעלה הוא שלך, ואפשר לשנות אותו כאן או בשיחה עם ויקטור.</div>`);
    if (!own && pl.clipped) notes.push(`<div class="note">הקצב שבחרת היה מוריד אותך מתחת ל ${fmt(pl.floor)} קלוריות ביום, וזה לא בריא. התוכנית נעצרת ברצפה, והקצב בפועל כ ${pl.weekly_rate_kg} ק״ג לשבוע.</div>`);
    if (o.condition === 'pregnant') notes.push('<div class="note warn">בהריון לא עובדים על ירידה במשקל. התוכנית שומרת על המשקל, וויקטור יעזור לאכול טוב. כל שינוי רק בתיאום עם הרופא.</div>');
    if (o.condition === 'nursing') notes.push('<div class="note warn">בהנקה יורדים לאט. הקצב הוגבל, וכדאי לתאם עם הרופא או הדיאטנית.</div>');
    if (o.condition === 'medical') notes.push('<div class="note warn">עם מצב רפואי או תרופות קבועות, כדאי להראות את התוכנית לרופא או לדיאטנית לפני שמתחילים.</div>');
    body = `
      <h1>התוכנית שלך</h1>
      <p class="lead">הגוף שלך שורף בערך ${fmt(pl.tdee)} קלוריות ביום. מזה נגזר היעד.</p>
      <div id="plan-live">
      <div class="plan-num">
        <div><b>${fmt(o.kcal)}</b><small>קלוריות ביום</small></div>
        <div><b>${fmt(o.protein)}</b><small>גרם חלבון</small></div>
        <div><b>${rate.toFixed(2).replace(/0$/, '')}</b><small>ק״ג לשבוע</small></div>
      </div>
      ${notes.join('')}
      </div>
      <div class="row">
        <label class="field"><span>יעד קלוריות</span><input data-f="kcal" data-live inputmode="numeric" value="${esc(o.kcal)}"></label>
        <label class="field"><span>חלבון (גרם)</span><input data-f="protein" data-live inputmode="numeric" value="${esc(o.protein)}"></label>
      </div>
      <div class="row">
        <label class="field"><span>יעד לשישי (לא חובה)</span><input data-f="fri" inputmode="numeric" placeholder="${esc(o.kcal)}" value="${esc(o.fri)}"></label>
        <label class="field"><span>יעד לשבת (לא חובה)</span><input data-f="sat" inputmode="numeric" placeholder="${esc(o.kcal)}" value="${esc(o.sat)}"></label>
      </div>
      <div class="note">זו נקודת פתיחה. בשיחת סיכום השבוע מכוונים אותה לפי מה שקורה בפועל.</div>`;
  }
  into.innerHTML = `
    <div class="center" id="ob">
      <div class="steps">${dots}</div>
      ${body}
      <div class="err">${esc(error)}</div>
      <div class="grow"></div>
      <button class="btn" data-act="ob-next">${o.step === 3 ? (o.editing ? 'שמירה' : 'מתחילים') : 'המשך'}</button>
      ${o.step > 0 || o.editing ? `<button class="btn ghost" style="margin-top:10px" data-act="ob-back">${o.step > 0 ? 'חזרה' : 'ביטול'}</button>` : ''}
    </div>`;
}

function readOnboardFields() {
  root.querySelectorAll('[data-f]').forEach((el) => { st.ob[el.dataset.f] = el.value.trim(); });
}

function validateOnboard() {
  const o = st.ob, n = (v) => parseFloat(String(v).replace(',', '.'));
  if (o.step === 0) {
    const by = n(o.birth_year), h = n(o.height_cm), w = n(o.weight_kg), year = new Date().getFullYear();
    if (!o.name) return 'חסר שם.';
    if (!(by >= 1920 && by <= year)) return 'שנת לידה בארבע ספרות, למשל 1990.';
    if (year - by < 18) return 'האפליקציה מיועדת לגיל 18 ומעלה.';
    if (!(h >= 120 && h <= 230)) return 'גובה בסנטימטרים, למשל 165.';
    if (!(w >= 30 && w <= 300)) return 'משקל בקילוגרמים, למשל 72.5.';
    Object.assign(o, { birth_year: by, height_cm: h, weight_kg: w });
  }
  if (o.step === 1) {
    const t = n(o.target), min = 18.5 * (o.height_cm / 100) ** 2;
    if (!(t >= 35 && t <= 250)) return 'משקל יעד בקילוגרמים.';
    if (t < min) return `משקל היעד נמוך מהטווח הבריא לגובה שלך. המינימום הוא ${kg1(Math.ceil(min * 10) / 10)} ק״ג.`;
    o.target = t;
  }
  if (o.step === 3) {
    const floor = o.sex === 'm' ? 1500 : 1200;
    const k = n(o.kcal), pr = n(o.protein);
    if (!(k >= floor && k <= 4500)) return `יעד הקלוריות צריך להיות בין ${fmt(floor)} ל 4,500.`;
    if (!(pr >= 40 && pr <= 250)) return 'יעד החלבון צריך להיות בין 40 ל 250 גרם.';
    for (const f of ['fri', 'sat']) {
      if (o[f] === '' || o[f] == null) { o[f] = ''; continue; }
      const v = n(o[f]);
      if (!(v >= floor && v <= 5000)) return `היעד לשישי ולשבת צריך להיות בין ${fmt(floor)} ל 5,000, או ריק.`;
      o[f] = Math.round(v);
    }
    Object.assign(o, { kcal: Math.round(k), protein: Math.round(pr) });
  }
  return '';
}

async function onboardNext() {
  readOnboardFields();
  const o = st.ob, error = validateOnboard();
  if (error) return renderOnboard(error);
  if (o.step < 3) { o.step++; return renderOnboard(); }
  const btn = $('[data-act="ob-next"]');
  btn.disabled = true;
  const base = calcPlan(o);
  const plan = {
    ...base, kcal_target: o.kcal, protein_target: o.protein, fri_kcal: o.fri || null, sat_kcal: o.sat || null,
    weekly_rate_kg: Math.min(1, Math.max(0, Math.round((((base.tdee - o.kcal) * 7) / 7700) * 100) / 100)),
  };
  const profile = {
    name: o.name, sex: o.sex, birth_year: o.birth_year, height_cm: o.height_cm, weight_kg: o.weight_kg,
    activity: o.activity, condition: o.condition, prefs: o.prefs,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jerusalem',
  };
  try {
    st.data = await api('save_profile', { profile, plan });
    if (o.editing) await api('log_weight', { kg: o.weight_kg }).then((d) => { st.data = d; });
    st.loadedAt = Date.now();
    st.tab = o.editing ? 'today' : 'chat';
    showApp();
  } catch (e) {
    renderOnboard(e.message);
  }
}

// ---------- app shell ----------
function showApp() {
  const name = st.data.profile?.name || '';
  root.innerHTML = `
    <header class="top">
      <div><div class="hello">היי ${esc(name)}</div><div class="date">${new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
      <button class="icon-btn" data-act="settings" aria-label="הגדרות">${ICON.gear}</button>
    </header>
    <main id="view"></main>
    <nav class="tabs">
      <button data-tab="today">${ICON.today}היום</button>
      <button data-tab="chat">${ICON.chat}ויקטור</button>
      <button data-tab="progress">${ICON.chart}התקדמות</button>
    </nav>`;
  renderTab();
}

function renderTab() {
  const view = $('#view');
  if (!view) return;
  root.querySelectorAll('nav.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === st.tab));
  view.className = st.tab === 'chat' ? 'chatmode' : '';
  if (st.tab === 'today') view.innerHTML = todayHtml();
  else if (st.tab === 'progress') view.innerHTML = progressHtml();
  else renderChat();
}

// Friday and Saturday can carry their own calorie target.
const targetFor = (day) => {
  const p = st.data.plan, wd = new Date(day + 'T12:00:00').getDay();
  return +(wd === 5 ? p.fri_kcal : wd === 6 ? p.sat_kcal : 0) || p.kcal_target;
};

const dayTotals = (day) => {
  const list = st.data.meals.filter((m) => m.day === day);
  return { list, kcal: list.reduce((s, m) => s + (+m.kcal || 0), 0), protein: list.reduce((s, m) => s + (+m.protein_g || 0), 0) };
};

// ---------- today ----------
function todayHtml() {
  const d = st.data, plan = d.plan, today = dayStr();
  const t = dayTotals(today);
  const target = targetFor(today), left = target - t.kcal, over = left < 0;
  const C = 2 * Math.PI * 54, frac = Math.min(1, t.kcal / target);
  const row = d.health.find((x) => x.day === today);
  const h = row && (row.steps != null || row.active_kcal != null) ? row : null;
  const lastHealth = d.health.some((x) => x.steps != null || x.active_kcal != null);
  const water = row?.water_ml || 0, waterGoal = plan.water_ml || 2000;
  const w = d.weights.length ? d.weights[d.weights.length - 1] : null;
  const start = plan.start_weight_kg, goal = plan.target_weight_kg;
  const done = w && start > goal ? Math.max(0, Math.min(1, (start - w.kg) / (start - goal))) : 0;
  const delta = w ? w.kg - start : 0;

  const watch = h
    ? `<div class="stats"><div><b>${fmt(h.steps ?? 0)}</b><small>צעדים</small></div><div><b>${fmt(h.active_kcal ?? 0)}</b><small>קלוריות פעילות</small></div></div>
       <a class="btn ghost small" style="margin-top:12px" href="shortcuts://run-shortcut?name=${SHORTCUT}">סנכרון עכשיו</a>`
    : lastHealth
    ? `<p class="muted">עוד לא הגיעו נתונים היום.</p><a class="btn ghost small" style="margin-top:10px" href="shortcuts://run-shortcut?name=${SHORTCUT}">סנכרון עכשיו</a>`
    : `<p class="muted">השעון עוד לא מחובר. חיבור חד פעמי של כמה דקות.</p><button class="btn ghost small" style="margin-top:10px" data-act="settings">לחיבור השעון</button>`;

  return `
    <div class="card ring-card">
      <div class="ring ${over ? 'over' : ''}">
        <svg viewBox="0 0 120 120"><circle class="bg" cx="60" cy="60" r="54"/><circle class="fg" cx="60" cy="60" r="54" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/></svg>
        <div class="mid"><b>${fmt(Math.abs(left))}</b><small>${over ? 'קלוריות מעל היעד' : 'קלוריות נשארו'}</small></div>
      </div>
      <div class="ring-side">
        <div class="kv"><span>אכלת</span><span>${fmt(t.kcal)}</span></div>
        <div class="kv"><span>יעד</span><span>${fmt(target)}</span></div>
        <div class="kv" style="margin-top:8px"><span>חלבון</span><span>${fmt(t.protein)} / ${plan.protein_target} ג׳</span></div>
        <div class="bar"><i style="width:${Math.min(100, (t.protein / plan.protein_target) * 100)}%"></i></div>
      </div>
    </div>
    <div class="chips">
      <button class="chip" data-ask="מה כדאי לי לאכול עכשיו?">מה לאכול עכשיו?</button>
      <button class="chip" data-prefill="אכלתי ">אכלתי…</button>
      <button class="chip" data-prefill="בא לי ">בא לי…</button>
      <button class="chip" data-prefill="יש לי בבית ">יש לי בבית…</button>
      <button class="chip" data-prefill="תשמור ברשימת המאכלים שלי: ">לשמור מאכל…</button>
    </div>
    <div class="card"><h3>ארוחות היום</h3>
      ${t.list.length
        ? t.list.map((m) => `<div class="meal"><div class="d">${esc(m.description)}<small>${fmt(m.kcal)} קלוריות · ${fmt(m.protein_g)} ג׳ חלבון</small></div><button class="x" data-del="${m.id}" aria-label="מחיקה">×</button></div>`).join('')
        : '<p class="muted">עוד לא נרשם כלום. ספרי לוויקטור מה אכלת, או שלחי לו תמונה.</p>'}
    </div>
    <div class="card"><h3>מים</h3>
      <div class="kv"><span>שתית היום</span><span>${(water / 1000).toFixed(2).replace(/\.?0+$/, '') || '0'} מתוך ${waterGoal / 1000} ליטר</span></div>
      <div class="bar"><i style="width:${Math.min(100, (water / waterGoal) * 100)}%"></i></div>
      <div class="row" style="margin-top:12px">
        <button class="btn ghost small" data-water="250">+ כוס</button>
        <button class="btn ghost small" data-water="500">+ חצי ליטר</button>
        ${water ? '<button class="btn ghost small" data-water="-250">ביטול כוס</button>' : ''}
      </div>
    </div>
    <div class="card"><h3>Apple Watch</h3>${watch}</div>
    <div class="card"><h3>משקל</h3>
      ${w ? `<div class="stats">
          <div><b>${kg1(w.kg)}</b><small>עכשיו</small></div>
          <div><b dir="ltr">${delta > 0 ? '+' : delta < 0 ? '−' : ''}${kg1(Math.abs(delta))}</b><small>מההתחלה</small></div>
          <div><b>${kg1(goal)}</b><small>יעד</small></div></div>
          <div class="bar" style="margin-top:12px"><i style="width:${done * 100}%"></i></div>` : ''}
      <form class="inline-form" id="wform"><input id="wkg" inputmode="decimal" placeholder="נשקלתי היום (ק״ג)"><button class="btn small" type="submit">שמירה</button></form>
    </div>`;
}

// ---------- chat ----------
function renderChat() {
  const view = $('#view');
  const msgs = [...st.data.messages, ...st.local];
  const list = msgs.length
    ? msgs.map((m) => {
        if (m.role === 'fail') return `<div class="msg fail">${esc(m.text)}</div>`;
        if (m.role === 'typing') return '<div class="msg assistant"><span class="typing"><i></i><i></i><i></i></span></div>';
        const img = m.preview ? `<img src="${m.preview}" alt="">` : '';
        const text = m.had_image && m.text === '📷' ? '📷 תמונה' : m.text;
        return `<div class="msg ${m.role}">${img}${m.role === 'assistant' ? rich(text) : esc(text)}</div>`;
      }).join('')
    : `<div class="empty-chat"><b>אני כאן</b>ספרי לי מה אכלת, שאלי אם משהו נכנס ביום שלך,<br>בכתב, בהקלטה או בתמונה של הצלחת.</div>`;
  const draft = $('#input')?.value || st.draft || '';
  st.draft = '';
  view.innerHTML = `
    <div class="msgs" id="msgs">${list}</div>
    ${msgs.length ? '' : `<div class="chips chat-chips">
      <button class="chip" data-ask="לא אכלתי היום כלום, מה כדאי לאכול עכשיו?">לא אכלתי כלום היום</button>
      <button class="chip" data-prefill="יש לי בבית ">יש לי בבית…</button>
      <button class="chip" data-prefill="בא לי ">בא לי…</button></div>`}
    ${st.image ? `<div class="preview"><img src="${st.image.preview}" alt=""><span>תמונה מצורפת</span><button class="icon-btn" data-act="drop-image" aria-label="הסרה">${ICON.close}</button></div>` : ''}
    ${st.rec ? `<div class="composer in-app recbar">
      <button class="btn ghost small" data-act="rec-cancel">ביטול</button>
      <div class="rec-time"><i></i><span id="rec-time">0:00</span></div>
      <button class="round send" data-act="rec-send" aria-label="שליחת ההקלטה">${ICON.send}</button>
    </div>` : `<form class="composer in-app" id="composer">
      <label class="round cam" aria-label="תמונה">${ICON.cam}<input id="file" type="file" accept="image/*" hidden></label>
      <button class="round cam" type="button" data-act="rec-start" aria-label="הקלטה" ${st.sending ? 'disabled' : ''}>${ICON.mic}</button>
      <textarea id="input" rows="1" placeholder="כתבי לוויקטור…" enterkeyhint="send">${esc(draft)}</textarea>
      <button class="round send" type="submit" aria-label="שליחה" ${st.sending ? 'disabled' : ''}>${ICON.send}</button>
    </form>`}`;
  const box = $('#msgs');
  box.scrollTop = box.scrollHeight;
  autoGrow($('#input'));
}

function autoGrow(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(120, el.scrollHeight + 2) + 'px';
}

function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const dataUrl = c.toDataURL('image/jpeg', 0.82);
      resolve({ media_type: 'image/jpeg', data: dataUrl.split(',')[1], preview: dataUrl });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('לא הצלחתי לקרוא את התמונה.')); };
    img.src = url;
  });
}

async function sendChat(text, audio) {
  text = (text || '').trim();
  const image = audio ? null : st.image;
  if (st.sending || (!text && !image && !audio)) return;
  st.sending = true;
  if (!audio) st.image = null;
  st.local = [{ role: 'user', text: audio ? '🎤 הקלטה…' : text, preview: image?.preview }, { role: 'typing' }];
  if (st.tab !== 'chat') { st.tab = 'chat'; renderTab(); } else { const i = $('#input'); if (i) i.value = ''; renderChat(); }
  try {
    const now = new Date().toLocaleString('he-IL', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
    const res = await api('chat', { text, now, audio, image: image ? { media_type: image.media_type, data: image.data } : undefined });
    st.data = res.state;
    st.loadedAt = Date.now();
    st.local = [];
  } catch (e) {
    st.local = [{ role: 'user', text: audio ? '🎤 הקלטה' : text, preview: image?.preview }, { role: 'fail', text: e.message }];
    if (!audio) { st.draft = text; st.image = image; }
  }
  st.sending = false;
  if (st.tab === 'chat') renderChat();
}

// ---------- voice notes ----------
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = () => reject(new Error('לא הצלחתי לקרוא את ההקלטה.'));
    fr.readAsDataURL(blob);
  });
}

async function startRec() {
  if (st.rec || st.sending) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('אין כאן הקלטה. אפשר להכתיב עם המיקרופון של המקלדת.');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('אין גישה למיקרופון. צריך לאשר אותה בהגדרות.'); }
  const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.start();
  st.rec = { recorder, chunks, stream, started: Date.now(), timer: setInterval(tickRec, 500) };
  if (st.tab === 'chat') renderChat();
}

function tickRec() {
  const r = st.rec, el = $('#rec-time');
  if (!r) return;
  const s = Math.floor((Date.now() - r.started) / 1000);
  if (el) el.textContent = `${Math.floor(s / 60)}:${pad(s % 60)}`;
  if (s >= 120) stopRec(true); // two minutes is plenty for one message
}

function stopRec(send) {
  const r = st.rec;
  if (!r) return;
  clearInterval(r.timer);
  st.rec = null;
  r.recorder.onstop = async () => {
    r.stream.getTracks().forEach((t) => t.stop());
    if (!send) return;
    const type = (r.recorder.mimeType || 'audio/mp4').split(';')[0];
    const blob = new Blob(r.chunks, { type });
    if (blob.size < 2000) return toast('ההקלטה קצרה מדי.');
    try { sendChat('', { media_type: type, data: await blobToBase64(blob) }); } catch (e) { toast(e.message); }
  };
  r.recorder.stop();
  if (st.tab === 'chat') renderChat();
}

// ---------- progress ----------
function weightChart(weights, plan) {
  if (weights.length < 2) return '<p class="muted">אחרי שתי שקילות יופיע כאן הגרף. שקילה פעם או פעמיים בשבוע, בבוקר, מספיקה.</p>';
  const W = 320, H = 170, L = 8, R = 34, T = 10, B = 22;
  const t0 = Date.parse(weights[0].day), t1 = Date.parse(weights[weights.length - 1].day), span = Math.max(1, t1 - t0);
  const vals = weights.map((w) => +w.kg).concat(plan.target_weight_kg);
  const lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals) + 0.5);
  const x = (day) => L + ((Date.parse(day) - t0) / span) * (W - L - R);
  const y = (kg) => T + ((hi - kg) / (hi - lo)) * (H - T - B);
  const pts = weights.map((w) => `${x(w.day).toFixed(1)},${y(w.kg).toFixed(1)}`);
  const ticks = [hi, (hi + lo) / 2, lo];
  const dm = (day) => { const p = day.split('-'); return `${+p[2]}.${+p[1]}`; };
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" direction="ltr">
    ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${W - R + 5}" y="${y(v) + 3}">${kg1(v)}</text>`).join('')}
    <line class="goal" x1="${L}" x2="${W - R}" y1="${y(plan.target_weight_kg)}" y2="${y(plan.target_weight_kg)}"/>
    <polyline class="line" points="${pts.join(' ')}"/>
    ${weights.length <= 40 ? weights.map((w) => `<circle class="dot" r="3" cx="${x(w.day).toFixed(1)}" cy="${y(w.kg).toFixed(1)}"/>`).join('') : ''}
    <text x="${L}" y="${H - 6}">${dm(weights[0].day)}</text>
    <text x="${W - R}" y="${H - 6}" text-anchor="end">${dm(weights[weights.length - 1].day)}</text>
  </svg>`;
}

function progressHtml() {
  const d = st.data, plan = d.plan, today = dayStr(), ws = d.weights;
  const w = ws.length ? ws[ws.length - 1] : null;
  const lost = w ? plan.start_weight_kg - w.kg : 0;
  const togo = w ? Math.max(0, w.kg - plan.target_weight_kg) : 0;
  const days = w ? Math.max(1, Math.round((Date.parse(w.day) - Date.parse(plan.start_day)) / 864e5)) : 0;
  const pace = days >= 7 ? (lost / days) * 7 : null;

  const dayNames = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
  const cols = [];
  let max = plan.kcal_target * 1.25;
  for (let i = 6; i >= 0; i--) { const day = addDays(today, -i); const t = dayTotals(day); cols.push({ day, ...t }); max = Math.max(max, t.kcal); }
  const logged = cols.filter((c) => c.list.length);
  const avg = logged.length ? logged.reduce((s, c) => s + c.kcal, 0) / logged.length : 0;
  const hs = d.health.filter((h) => h.day > addDays(today, -7) && h.steps != null);
  const stepsAvg = hs.length ? hs.reduce((s, h) => s + h.steps, 0) / hs.length : null;

  return `
    <div class="card"><h3>משקל</h3>
      ${weightChart(ws, plan)}
      <div class="stats" style="margin-top:14px">
        <div><b>${lost >= 0 ? kg1(lost) : '+' + kg1(-lost)}</b><small>${lost >= 0 ? 'ק״ג ירדו' : 'ק״ג עלו'}</small></div>
        <div><b>${kg1(togo)}</b><small>ק״ג ליעד</small></div>
        <div><b>${pace == null ? '–' : kg1(pace)}</b><small>ק״ג לשבוע בפועל</small></div>
      </div>
      ${pace == null ? '<p class="muted" style="margin-top:10px;font-size:14px">הקצב בפועל יופיע אחרי שבוע של שקילות.</p>' : ''}
    </div>
    <div class="card"><h3>קלוריות · 7 ימים</h3>
      <div class="days">
        <div class="target" style="bottom:${(plan.kcal_target / max) * 100}%"></div>
        ${cols.map((c) => `<i class="${!c.list.length ? 'none' : c.kcal > targetFor(c.day) ? 'over' : ''}" style="height:${c.list.length ? (c.kcal / max) * 100 : 0}%"></i>`).join('')}
      </div>
      <div class="daynames">${cols.map((c) => `<small>${dayNames[new Date(c.day + 'T12:00:00').getDay()]}</small>`).join('')}</div>
      <div class="kv" style="margin-top:12px"><span>ממוצע בימים שנרשמו</span><span>${logged.length ? fmt(avg) : '–'} / ${fmt(plan.kcal_target)}</span></div>
      <div class="kv"><span>ימים שנרשמו</span><span>${logged.length} מתוך 7</span></div>
      <div class="kv"><span>צעדים, ממוצע יומי</span><span>${stepsAvg == null ? '–' : fmt(stepsAvg)}</span></div>
    </div>
    <button class="btn ghost" data-ask="איך אני מתקדמת? תן לי סיכום קצר של השבוע האחרון ומה כדאי לשפר.">סיכום שבועי מוויקטור</button>`;
}

// ---------- settings ----------
async function showSettings() {
  const d = st.data, plan = d.plan;
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.innerHTML = `
    <header class="top"><div class="hello">הגדרות</div><button class="icon-btn" data-act="close-sheet" aria-label="סגירה">${ICON.close}</button></header>
    <div class="body">
      <div class="card"><h3>התוכנית</h3>
        <div class="kv"><span>יעד יומי</span><span>${fmt(plan.kcal_target)} קלוריות · ${plan.protein_target} ג׳ חלבון</span></div>
        <div class="kv"><span>משקל יעד</span><span>${kg1(plan.target_weight_kg)} ק״ג</span></div>
        <div class="kv"><span>קצב מתוכנן</span><span>${plan.weekly_rate_kg} ק״ג לשבוע</span></div>
        <button class="btn ghost small" style="margin-top:12px" data-act="edit-profile">עדכון פרטים ויעד</button>
      </div>
      <div class="card"><h3>המאכלים שלי</h3>
        ${(d.foods || []).length
          ? d.foods.map((f) => `<div class="meal"><div class="d">${esc(f.name)}<small>ל ${esc(f.per)}: ${fmt(f.kcal)} קלוריות${f.protein_g != null ? ` · ${fmt(f.protein_g)} ג׳ חלבון` : ''}</small>${f.note ? `<small>${esc(f.note)}</small>` : ''}</div><button class="x" data-delfood="${f.id}" aria-label="מחיקה">×</button></div>`).join('')
          : '<p class="muted">עוד אין כאן כלום.</p>'}
        <p class="muted" style="font-size:14px;margin-top:10px">כדי להוסיף: שלחי לוויקטור תמונה של תווית, או ספרי לו מתכון עם המשקלים, ובקשי ממנו לשמור. מאז הוא יחשב לפי המספרים האלה ולא לפי הערכה.</p>
      </div>
      <div class="card"><h3>חיבור Apple Watch</h3>
        <p>הנתונים מגיעים מאפליקציית הבריאות באייפון דרך קיצור קטן. מגדירים פעם אחת, כחמש דקות.</p>
        <ol class="guide">
          <li>פתחי את אפליקציית <b>קיצורים</b> (Shortcuts), לחצי <b>+</b>, וקראי לקיצור <code>${SHORTCUT}</code>.</li>
          <li>הוסיפי פעולה <b>Find Health Samples</b> (חיפוש דגימות בריאות). ב Type בחרי <b>Steps</b> (צעדים), והוסיפי מסנן: Start Date ← <b>is today</b>. הוסיפי מסנן שני: <b>Source</b> (מקור) ← <b>is</b> ← השם של ה Apple Watch שלך, אחרת הצעדים נספרים פעמיים, פעם מהטלפון ופעם מהשעון. מתחתיה הוסיפי פעולה <b>Calculate Statistics</b> (חישוב נתונים סטטיסטיים) ובחרי בה <b>Sum</b> (סכום).</li>
          <li>הוסיפי שוב את אותן שתי פעולות, הפעם עם Type <b>Active Energy</b> (אנרגיה פעילה) ואותו מסנן של היום.</li>
          <li>הוסיפי פעולה <b>Get Contents of URL</b> (קבלת תוכן של כתובת), והדביקי את הכתובת:
            <div class="copy"><code id="s-url">${esc(new URL(API, location.href).href)}</code><button class="btn small" data-copy="s-url">העתקה</button></div>
            פתחי את החץ שבפעולה, שני את Method ל <b>POST</b>, ב Request Body בחרי <b>JSON</b>, והוסיפי ארבעה שדות מסוג Text:
            <br><code>action</code> ← <code>health</code>
            <br><code>token</code> ← הקוד הזה:
            <div class="copy"><code id="s-token">טוען…</code><button class="btn small" data-copy="s-token">העתקה</button></div>
            <code>steps</code> ← Select Variable, ואז הקישי על התוצאה של הסכום הראשון
            <br><code>active</code> ← Select Variable, ואז הקישי על התוצאה של הסכום השני</li>
          <li>הריצי את הקיצור פעם אחת (▶) ואשרי לו גישה לנתוני הבריאות. חזרי לכאן, ובמסך היום יופיעו הצעדים.</li>
          <li>כדי שזה יקרה לבד: לשונית <b>Automation</b> ← <b>+</b> ← Time of Day ← 21:00, Daily ← <b>Run Immediately</b> ← בחרי ${SHORTCUT}.</li>
        </ol>
        <p class="muted" style="font-size:14px">אייפון נעול לא נותן לקרוא נתוני בריאות, ולכן האוטומציה תעבוד רק כשהטלפון פתוח באותה שעה. הכפתור "סנכרון עכשיו" במסך היום עובד תמיד.</p>
        <a class="btn ghost small" style="margin-top:10px" href="shortcuts://run-shortcut?name=${SHORTCUT}">סנכרון עכשיו</a>
      </div>
      <div class="card"><h3>ויקטור ב-Apple Watch</h3>
        <p>קיצור קטן שמאפשר לדבר עם ויקטור מהשעון ולקבל תשובה קצרה על המסך.</p>
        <ol class="guide">
          <li>באפליקציית קיצורים, קיצור חדש בשם <b>ויקטור</b>.</li>
          <li>פעולה ראשונה: <b>הכתבת מלל</b> (Dictate Text). בשפה בחרי עברית.</li>
          <li>פעולה שנייה: <b>קבלת תוכן של כתובת אינטרנט</b>, עם אותה כתובת ואותו טוקן כמו בקיצור הסנכרון. שיטה POST, בקשת גוף JSON, ושלושה שדות מלל:
            <br><code>action</code> ← <code>ask</code>
            <br><code>token</code> ← הטוקן
            <br><code>text</code> ← בחירת משתנה, ואז המלל המוכתב</li>
          <li>פעולה שלישית: <b>הצגת תוצאה</b> (Show Result).</li>
          <li>בפרטי הקיצור (ⓘ) הדליקי את <b>הצג ב-Apple Watch</b>.</li>
        </ol>
        <p class="muted" style="font-size:14px">מה שנאמר לשעון נרשם ומופיע גם כאן, בשיחה עם ויקטור.</p>
      </div>
      <div class="card"><h3>חשבון</h3>
        <p class="muted" style="font-size:14px;margin-bottom:10px">ויקטור נותן הכוונה תזונתית כללית, ואינו תחליף לרופא או לדיאטנית.</p>
        <button class="btn ghost small" data-act="logout">יציאה מהמכשיר הזה</button>
      </div>
    </div>`;
  document.body.appendChild(sheet);
  try {
    $('#s-token', sheet).textContent = (await api('health_token')).token;
  } catch {
    $('#s-token', sheet).textContent = 'לא נטען, סגרי ופתחי שוב';
  }
}

// ---------- events ----------
document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-act],[data-tab],[data-set],[data-ask],[data-prefill],[data-del],[data-copy],[data-water],[data-delfood]');
  if (!el) return;
  const ds = el.dataset;
  if (ds.delfood) {
    el.disabled = true;
    try {
      st.data = await api('delete_food', { id: +ds.delfood });
      document.querySelector('.sheet')?.remove();
      showSettings();
    } catch (e) { toast(e.message); el.disabled = false; }
    return;
  }
  if (ds.water) {
    try { st.data = await api('add_water', { ml: +ds.water }); renderTab(); } catch (e) { toast(e.message); }
    return;
  }
  if (ds.tab) { st.tab = ds.tab; return renderTab(); }
  if (ds.set) { readOnboardFields(); st.ob[ds.set] = ds.set === 'rate' ? +ds.v : ds.v; return renderOnboard(); }
  if (ds.ask) return sendChat(ds.ask);
  if (ds.prefill) { document.querySelector('.sheet')?.remove(); st.tab = 'chat'; st.draft = ds.prefill; renderTab(); const i = $('#input'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); return; }
  if (ds.del) {
    el.disabled = true;
    try { st.data = await api('delete_meal', { id: +ds.del }); renderTab(); } catch (e) { toast(e.message); el.disabled = false; }
    return;
  }
  if (ds.copy) {
    const text = document.getElementById(ds.copy).textContent;
    try { await navigator.clipboard.writeText(text); toast('הועתק'); } catch { toast('סמני את הטקסט והעתיקי ידנית'); }
    return;
  }
  switch (ds.act) {
    case 'reload': return boot();
    case 'ob-next': return onboardNext();
    case 'ob-back':
      readOnboardFields();
      if (st.ob.step > 0) { st.ob.step--; return renderOnboard(); }
      return showApp();
    case 'settings': return showSettings();
    case 'close-sheet': return el.closest('.sheet').remove();
    case 'edit-profile': document.querySelector('.sheet')?.remove(); return showOnboard(true);
    case 'drop-image': st.image = null; return renderChat();
    case 'rec-start': return startRec();
    case 'rec-cancel': return stopRec(false);
    case 'rec-send': return stopRec(true);
    case 'logout':
      try { await api('logout'); } catch {}
      document.querySelector('.sheet')?.remove();
      setSession(null);
      return showLock();
  }
});

document.addEventListener('submit', async (ev) => {
  if (ev.target.id === 'composer') {
    ev.preventDefault();
    sendChat($('#input').value);
  }
  if (ev.target.id === 'wform') {
    ev.preventDefault();
    const kg = parseFloat($('#wkg').value.replace(',', '.'));
    if (!(kg >= 30 && kg <= 300)) return toast('משקל בקילוגרמים, למשל 71.8');
    try { st.data = await api('log_weight', { kg }); renderTab(); toast('נשמר'); } catch (e) { toast(e.message); }
  }
});

document.addEventListener('input', (ev) => { if (ev.target.id === 'input') autoGrow(ev.target); });

document.addEventListener('keydown', (ev) => {
  // Enter sends on a hardware keyboard; on the phone the keyboard's own send key does.
  if (ev.target.id === 'input' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && matchMedia('(pointer: fine)').matches) {
    ev.preventDefault();
    sendChat(ev.target.value);
  }
});

// On the plan screen, typing a new target updates the pace and the date below it.
// Only the numbers block is swapped, so the button she is about to tap stays in place.
document.addEventListener('change', (ev) => {
  if (!ev.target.matches?.('[data-live]') || !st.ob || !$('#plan-live')) return;
  readOnboardFields();
  const tmp = document.createElement('div');
  renderOnboard('', tmp);
  $('#plan-live').innerHTML = $('#plan-live', tmp).innerHTML;
});

document.addEventListener('change', async (ev) => {
  if (ev.target.id !== 'file' || !ev.target.files[0]) return;
  try { st.image = await fileToImage(ev.target.files[0]); renderChat(); $('#input')?.focus(); } catch (e) { toast(e.message); }
});

// Refresh when coming back to the app (after the sync shortcut, or the next morning).
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !st.session || !st.data?.profile || st.sending || !$('#view')) return;
  if (Date.now() - st.loadedAt < 15000) return;
  try {
    await loadState();
    if (st.tab !== 'chat' || !$('#input')?.value) { const sheet = document.querySelector('.sheet'); if (!sheet) showApp(); }
  } catch {}
});

// Keep the layout glued to the visible area when the iOS keyboard opens.
if (window.visualViewport) {
  const fit = () => {
    document.documentElement.style.setProperty('--vh', visualViewport.height + 'px');
    document.documentElement.classList.toggle('kb', window.innerHeight - visualViewport.height > 120);
    window.scrollTo(0, 0);
    const box = $('#msgs');
    if (box) box.scrollTop = box.scrollHeight;
  };
  visualViewport.addEventListener('resize', fit);
  fit();
}

boot();
