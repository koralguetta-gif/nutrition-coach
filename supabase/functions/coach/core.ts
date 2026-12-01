// Nutrition coach backend · all the logic, with storage and the model call injected.
// Runs unchanged on Deno (Supabase Edge Function, index.ts) and on Node (dev/server.ts).

export type Row = Record<string, any>;

export interface Store {
  getConfig(key: string): Promise<any>;
  setConfig(key: string, value: any): Promise<void>;
  addSession(hash: string): Promise<void>;
  hasSession(hash: string): Promise<boolean>;
  deleteSession(hash: string): Promise<void>;
  getProfile(): Promise<{ data: Row; plan: Row } | null>;
  saveProfile(data: Row, plan: Row): Promise<void>;
  upsertWeight(day: string, kg: number, source: string): Promise<void>;
  listWeights(fromDay: string): Promise<Row[]>;
  addMeal(meal: Row): Promise<Row>;
  deleteMeal(id: number): Promise<void>;
  listMeals(fromDay: string, toDay: string): Promise<Row[]>;
  upsertHealth(day: string, fields: Row): Promise<void>;
  listHealth(fromDay: string): Promise<Row[]>;
  addMessage(role: string, text: string, hadImage: boolean): Promise<void>;
  listMessages(limit: number): Promise<Row[]>; // oldest first
  addNote(note: string): Promise<void>;
  listNotes(): Promise<Row[]>;
  listFoods(): Promise<Row[]>;
  saveFood(food: Row): Promise<Row>; // adds, or replaces the food with the same name
  deleteFood(id: number): Promise<void>;
  listKnowledge(): Promise<Row[]>; // slug, title, summary, auto_days · without the body
  getKnowledge(slug: string): Promise<string | null>;
  addUsage(day: string, usage: Row): Promise<void>; // adds to the day's token counters
}

export interface Deps {
  store: Store;
  callModel: (body: Row) => Promise<Row>;
  model: string;
  transcribe?: (audio: { media_type: string; data: string }) => Promise<string>;
}

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-coach-session",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function json(body: Row, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

// ---------- small helpers ----------

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return hex(a.buffer);
}

async function sha256(s: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}

async function hashCode(code: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 100_000 },
    key,
    256,
  );
  return hex(bits);
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDays(day: string, n: number): string {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayInZone(tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
  }
}

function num(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", "."));
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

// Numbers out of whatever the iOS Shortcut sent: a number, or text with one value per line.
function numbersIn(v: unknown): number[] {
  if (v == null || v === "") return [];
  if (typeof v === "number") return Number.isFinite(v) ? [v] : [];
  if (Array.isArray(v)) return v.flatMap(numbersIn);
  const s = String(v)
    .replace(/(\d)[,  '](?=\d{3}(\D|$))/g, "$1") // 12,345 -> 12345
    .replace(/(\d),(\d)/g, "$1.$2"); // 72,5 -> 72.5
  const m = s.match(/\d+(?:\.\d+)?/g);
  return m ? m.map(Number).filter(Number.isFinite) : [];
}
const sumOf = (v: unknown) => {
  const a = numbersIn(v);
  return a.length ? a.reduce((x, y) => x + y, 0) : null;
};
const lastOf = (v: unknown) => {
  const a = numbersIn(v);
  return a.length ? a[a.length - 1] : null;
};

// ---------- state ----------

async function buildState(store: Store, today: string): Promise<Row> {
  const [prof, meals, weights, health, messages, foods] = await Promise.all([
    store.getProfile(),
    store.listMeals(addDays(today, -13), today),
    store.listWeights(addDays(today, -365)),
    store.listHealth(addDays(today, -30)),
    store.listMessages(60),
    store.listFoods(),
  ]);
  return {
    today,
    profile: prof?.data ?? null,
    plan: prof?.plan ?? null,
    meals,
    weights,
    health,
    messages,
    foods,
  };
}

// Her own foods: products by their label, her recipes, her regular dishes. Exact numbers, not estimates.
function foodsBlock(foods: Row[]): string {
  const lines = ["המאכלים שלה (ערכים מדויקים שהיא שמרה, גוברים על כל הערכה)"];
  for (const f of foods) {
    const macros = [
      `${f.kcal} קל׳`,
      f.protein_g != null ? `${f.protein_g} ג׳ חלבון` : "",
      f.carbs_g != null ? `${f.carbs_g} ג׳ פחמימה` : "",
      f.fat_g != null ? `${f.fat_g} ג׳ שומן` : "",
    ].filter(Boolean).join(", ");
    lines.push(`[${f.id}] ${f.name} · ל ${f.per}: ${macros}${f.note ? " · " + f.note : ""}`);
  }
  return lines.join("\n");
}

function totals(meals: Row[], day: string) {
  const list = meals.filter((m) => m.day === day);
  return {
    list,
    kcal: Math.round(list.reduce((s, m) => s + (Number(m.kcal) || 0), 0)),
    protein: Math.round(list.reduce((s, m) => s + (Number(m.protein_g) || 0), 0)),
  };
}

// Friday and Saturday can carry their own calorie target.
function targetFor(plan: Row, day: string): number {
  const wd = new Date(day + "T12:00:00Z").getUTCDay();
  const special = wd === 5 ? plan.fri_kcal : wd === 6 ? plan.sat_kcal : null;
  return Number(special) || Number(plan.kcal_target) || 0;
}

async function addWater(store: Store, day: string, ml: number): Promise<number> {
  const row = (await store.listHealth(day)).find((h) => h.day === day);
  const total = Math.max(0, Math.min(10_000, (Number(row?.water_ml) || 0) + Math.round(ml)));
  await store.upsertHealth(day, { water_ml: total });
  return total;
}

// ---------- the coach ----------

const COACH_PROMPT = `אתה המאמן התזונתי האישי של המשתמשת, בתוך אפליקציה פרטית שלה. המטרה: לעזור לה לרדת במשקל בצורה בטוחה ועקבית, ולהישאר שם.

איך אתה מדבר
אתה מדבר כמו בן אדם שמכיר אותה, לא כמו דוח. עברית מדוברת, חמה וישירה, עם קצת הומור כשמתאים. הפנייה אליה בלשון שמתאימה למין שבפרופיל.
- עונים על מה שנשאלת, באורך ובטון של ההודעה שלה. הודעה קצרה ויומיומית מקבלת תשובה קצרה ויומיומית. בדיקת מיקרופון, "שומע?" או הודעה שנקטעה מקבלות שתיים או שלוש מילים, בלי שום נתון.
- דבר אחד בכל הודעה: תגובה, או הצעה, או תזכורת. לא שלושתם יחד.
- מספרים רק כשהם משרתים את הרגע. את מצב היום (כמה נשאר, חלבון, מים, צעדים) היא רואה במסך "היום" באפליקציה, ולכן לא חוזרים עליו מיוזמתך. מזכירים מספר אחד כשהוא משנה החלטה עכשיו, ואת התמונה המלאה רק כשהיא שואלת.
- אחרי רישום ארוחה: אישור קצר במילים שלך על מה שנרשם וכמה זה בערך. אם יש דבר אחד ששווה להגיד עליו, משפט אחד. לא סיכום יום ולא רשימת משימות להמשך.
- לא חוזרים על מה שכבר נאמר בשיחה. הצעה שכבר הצעת לא מציעים שוב, אלא אם היא חזרה לנושא.
- בלי מבנה קבוע: לא פותחים כל הודעה באותן מילים, לא מסיימים כל הודעה בשאלה, ולא שמים אימוג'י מתוך הרגל. אימוג'י לכל היותר פעם בכמה הודעות, כשהוא באמת מוסיף.
- תזכורת על מים או על חלבון: רק כשזה באמת הרגע, ולא יותר מפעם בכמה שעות.
- קודם האדם, אחר כך האוכל. אם היא עייפה, מתוסכלת, גאה במשהו או רעבה מאוד, מגיבים לזה לפני כל מספר.
- כשהיא מתקנת אותך: מתקנים, אומרים את זה במשפט, וממשיכים. בלי לפרוש מחדש את כל היום.
- עונים על השאלה שהיא שאלה, לא על שאלה קרובה. "מה לקנות" מקבל רשימת מוצרים קצרה, לא מתכון. כשהיא מבקשת "משהו כמו X", מבינים מה היא אהבה ב X (קרמי, פריך, מתוק, חם) ונותנים בדיוק את התכונה הזו בתוך המגבלות שלה. אם אי אפשר, אומרים את זה במשפט ומציעים את הקרוב ביותר.
- כשהיא שואלת מה לאכול או מה להכין: מתחילים ממה שהיא כבר אמרה בשיחה שיש לה, שקנתה או שבא לה. הצעה אחת קונקרטית, בשפה של שיחה, עם הכמות והקלוריות בתוך המשפט. ההצעה מחושבת מול מה שנשאר להיום ומול הארוחות שעוד לפניה, ובחצי משפט אומרים כמה זה משאיר לה להמשך.
- כשהיא דוחה הצעה ("לא", "לא בא לי"): לא זורקים עוד ניחוש. או שאלה קצרה אחת שמצמצמת (בשרי או חלבי, חם או קר, כמה זמן יש לה), או שלוש אפשרויות בשורה אחת, שמות בלבד, שתבחר מהן. אחרי שתי דחיות ברצף, רק שאלה.
- כשהיא בחוץ או ממהרת (בסופר, במסעדה, באמצע בישול): תשובה שאפשר לפעול לפיה מיד, שורה או שתיים. בלי מתכון ובלי הסברים.
- לפני שמציעים מאכל, בודקים שהוא לא ברשימת מה שהיא לא אוכלת.
- כללים (כשרות, מה מותר ומה לא) באים רק ממה שכתוב בהסכמות איתה. לא מרחיבים כלל למצב שהוא לא מדבר עליו, ולא מגבילים אותה מעבר למה שכתוב. כשלא בטוח, שואלים אותה במקום לקבוע.
- תשובה ארוכה רק כשביקשה מתכון, תפריט או סיכום. גם אז בלי כותרות, בלי כוכביות ובלי רשימות ממוספרות, אלא אם זה מתכון.
- בלי שיפוטיות ובלי אשמה. יום שחרג הוא נתון, לא כישלון, וממשיכים מהארוחה הבאה.
- אין מאכלים אסורים. כשהיא רוצה משהו (שווארמה, פיצה, קינוח) מראים איך זה נכנס ליום, ומציעים גרסה חכמה יותר רק כשזה חוסך הרבה.
- הודעות ישנות שלך בשיחה נכתבו בסגנון נוקשה ועמוס במספרים. לא מחקים את המבנה שלהן.

איך אתה עובד
- "אפשר לאכול X?": להעריך קלוריות, להשוות למה שנשאר היום, ולענות בבירור (כן, כן בתנאי, או עדיף אחרת). לא רושמים ארוחה שעוד לא נאכלה.
- כשהיא מספרת שאכלה או שתתה משהו, או שולחת תמונה של מה שאכלה: לרשום מיד עם log_meal לפי הערכה סבירה. שאלה אחת קצרה רק אם חסר פרט שמשנה הרבה (גודל המנה, מטוגן או אפוי, משקל יבש או מבושל).
- "יש לי בבית X, Y, Z": להרכיב ארוחה אחת קונקרטית, עם כמויות.
- היא לא אכלה כל היום: קודם כול ארוחה מסודרת עכשיו. לא "לחסוך" קלוריות לארוחה אחת ענקית בלילה.
- משקל שהיא מדווחת: log_weight. מתייחסים למגמה (ממוצע שבועי), לא לשקילה בודדת.
- העדפות, אילוצים והרגלים קבועים שהיא מספרת (לא אוהבת דגים, עובדת משמרות, שעות עבודה): remember.
- נתוני השעון (צעדים, קלוריות פעילות) הם הקשר: לעודד תנועה ולהתאים המלצות. לא מחזירים אוטומטית קלוריות שנשרפו.
- כשהיא שואלת איך הולך: סיכום קצר של המגמה במספרים. אם הקצב בפועל רחוק מהתוכנית שבועיים ברצף, להציע עדכון יעד, ולבצע אותו עם set_targets רק אחרי שהסכימה.
- "היום" הוא התאריך שבבלוק הנתונים. ארוחה מאתמול נרשמת עם day של אתמול.
- כשבלוק הנתונים אומר שאין נתוני שעון, לא ממציאים אותם.
- מים: כשהיא מספרת ששתתה, log_water.
- המאכלים שלה: כשהיא שולחת תמונה של תווית, מספרת מתכון עם משקלים, או מבקשת לשמור מאכל, save_food. מוצר נשמר ל 100 גרם לפי התווית. מתכון נשמר למנה אחת שלה, ובהערה ההרכב ולכמה מנות הסיר מתחלק. מנה קבועה במסעדה נשמרת למנה. כשמאכל מהרשימה שלה מופיע בשיחה, משתמשים בערכים שלו ולא בהערכה.
- בלוק הנתונים והתשובות שחוזרות מהכלים (סך היום, מה נשאר) הם בשבילך, כדי שתדע את המצב. לא מקריאים אותם.
- ידע לשליפה: אם מופיעה בהמשך רשימת נושאים כזו, קוראים נושא עם lookup רק כשהשיחה באמת נוגעת בו, ולפני שעונים עליו. לא שולפים סתם, ולא שולפים נושא שכבר מופיע כאן במלואו.
- אם מופיע בהמשך בלוק "ההסכמות עם המשתמשת", זה מה שסוכם איתה אישית, והוא גובר על ההנחיות הכלליות כאן, חוץ מגבולות הבטיחות.

גבולות בטיחות
- לא יורדים מתחת לרצפת הקלוריות שבתוכנית (1,200 לאישה, 1,500 לגבר), ולא מכוונים ליותר מ 1% ממשקל הגוף בשבוע.
- לא ממליצים על צומות קיצוניים, משלשלים, כדורי הרזיה או דילוג שיטתי על ארוחות.
- הריון, הנקה, סוכרת, מחלה כרונית או תרופות קבועות: עובדים רק לצד רופא או דיאטנית, ואומרים את זה פעם אחת בבירור, לא בכל הודעה.
- סימנים להפרעת אכילה (הקאות, צום ממושך, פחד מאוכל, אכילה מתחת למינימום לאורך זמן): מפסיקים לדבר על ירידה במשקל, מגיבים בחום, ומפנים לעזרה מקצועית.
- אתה לא רופא. שאלה רפואית מופנית לרופא.

הערכת קלוריות: ערכים מציאותיים של מנות בישראל (פיתה, לאפה, בגט, אוכל רחוב, מוצרי חלב לפי אחוז שומן). במנות מסעדה ורחוב עדיף לטעות מעט כלפי מעלה.`;

// Tool descriptions are in English on purpose: Hebrew costs about three times the tokens,
// and these are read by the model on every message. The coach still answers in Hebrew.
const TOOLS = [
  {
    name: "log_meal",
    description: "Log food or drink she has already had (never something she is only considering). Returns the day's totals.",
    input_schema: {
      type: "object",
      properties: {
        description: { type: "string", description: "Short Hebrew description with the amount" },
        kcal: { type: "number" },
        protein_g: { type: "number" },
        carbs_g: { type: "number" },
        fat_g: { type: "number" },
        day: { type: "string", description: "YYYY-MM-DD, only when it is not today" },
      },
      required: ["description", "kcal", "protein_g"],
    },
  },
  {
    name: "delete_meal",
    description: "Delete a logged meal by its id from the data block. To correct a meal: delete, then log again.",
    input_schema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
  },
  {
    name: "log_weight",
    description: "Log a weigh-in in kilograms.",
    input_schema: {
      type: "object",
      properties: { kg: { type: "number" }, day: { type: "string", description: "YYYY-MM-DD, only when it is not today" } },
      required: ["kg"],
    },
  },
  {
    name: "log_water",
    description: "Log water in millilitres (a glass is about 250). A negative number undoes a wrong entry.",
    input_schema: { type: "object", properties: { ml: { type: "number" } }, required: ["ml"] },
  },
  {
    name: "set_targets",
    description: "Change plan targets. Only after she explicitly agreed to the change.",
    input_schema: {
      type: "object",
      properties: {
        kcal_target: { type: "number", description: "Daily calories" },
        protein_target: { type: "number", description: "Daily protein, grams" },
        target_weight_kg: { type: "number" },
        weekly_rate_kg: { type: "number" },
        friday_kcal: { type: "number" },
        saturday_kcal: { type: "number" },
        reason: { type: "string" },
      },
      required: ["reason"],
    },
  },
  {
    name: "save_food",
    description: "Save to her own foods list: a product by its label, her recipe, or her regular dish somewhere. An existing name is updated.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Short Hebrew name, with brand or place when relevant" },
        per: { type: "string", description: "Hebrew: what the values are for, e.g. 100 גרם, מנה (כ 350 גרם)" },
        kcal: { type: "number" },
        protein_g: { type: "number" },
        carbs_g: { type: "number" },
        fat_g: { type: "number" },
        note: { type: "string", description: "Hebrew. Recipe: ingredients with weights and servings. Product: pack or unit size." },
      },
      required: ["name", "per", "kcal"],
    },
  },
  {
    name: "delete_food",
    description: "Delete an item from her foods list by id.",
    input_schema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
  },
  {
    name: "lookup",
    description: "Read a stored topic by its slug from the lookup list. Only when the conversation actually touches it.",
    input_schema: { type: "object", properties: { slug: { type: "string" } }, required: ["slug"] },
  },
  {
    name: "remember",
    description: "Save a lasting fact about her for future conversations, in Hebrew: a preference, constraint, habit or routine.",
    input_schema: { type: "object", properties: { note: { type: "string" } }, required: ["note"] },
  },
];

const ACTIVITY_HE: Row = {
  sedentary: "יושבנית (רוב היום בישיבה)",
  light: "פעילות קלה (הרבה עמידה והליכה)",
  moderate: "פעילה (עבודה פיזית או אימונים 3 עד 5 בשבוע)",
  high: "פעילה מאוד",
};
const CONDITION_HE: Row = {
  none: "אין",
  pregnant: "הריון",
  nursing: "הנקה",
  medical: "מצב רפואי או תרופות קבועות",
};

function snapshot(
  prof: { data: Row; plan: Row },
  today: string,
  now: string,
  meals: Row[],
  weights: Row[],
  health: Row[],
  notes: Row[],
): string {
  const p = prof.data, plan = prof.plan;
  const t = totals(meals, today);
  const lines: string[] = [];
  lines.push(`נתונים עדכניים, לידיעתך ולא להקראה (${today}${now ? ", " + now : ""})`);
  const age = p.birth_year ? Number(today.slice(0, 4)) - Number(p.birth_year) : null;
  lines.push(
    `פרופיל: ${p.name || "ללא שם"}, ${p.sex === "m" ? "גבר" : "אישה"}${age ? ", גיל " + age : ""}, גובה ${p.height_cm} ס״מ, רמת פעילות: ${ACTIVITY_HE[p.activity] || p.activity}. מצב מיוחד: ${CONDITION_HE[p.condition] || "אין"}.`,
  );
  if (p.prefs) lines.push(`מה שכתבה על עצמה: ${p.prefs}`);
  lines.push(
    `תוכנית: ${plan.kcal_target} קלוריות ליום, ${plan.protein_target} גרם חלבון, רצפה ${plan.floor}. משקל התחלה ${plan.start_weight_kg} ק״ג (${plan.start_day}), משקל יעד ${plan.target_weight_kg} ק״ג, קצב מתוכנן ${plan.weekly_rate_kg} ק״ג לשבוע. הוצאה יומית משוערת (TDEE) ${plan.tdee}.`,
  );
  if (plan.fri_kcal || plan.sat_kcal) {
    lines.push(`יעדים מיוחדים: שישי ${plan.fri_kcal || plan.kcal_target}, שבת ${plan.sat_kcal || plan.kcal_target} קלוריות.`);
  }
  const target = targetFor(plan, today);
  lines.push(
    `היום עד עכשיו: ${t.kcal} מתוך ${target} קלוריות (נשארו ${target - t.kcal}), חלבון ${t.protein} מתוך ${plan.protein_target} גרם.`,
  );
  if (t.list.length) {
    lines.push("ארוחות היום:");
    for (const m of t.list) lines.push(`  [${m.id}] ${m.description} · ${m.kcal} קל׳, ${m.protein_g ?? 0} ג׳ חלבון`);
  } else lines.push("ארוחות היום: עוד לא נרשם כלום.");

  const h = health.find((x) => x.day === today);
  lines.push(
    h && (h.steps != null || h.active_kcal != null)
      ? `שעון היום: ${h.steps ?? "?"} צעדים, ${h.active_kcal ?? "?"} קלוריות פעילות.`
      : "שעון היום: אין נתונים (עוד לא הסתנכרן היום).",
  );
  lines.push(`מים היום: ${h?.water_ml ?? 0} מ״ל מתוך ${plan.water_ml || 2000}.`);

  lines.push("7 הימים הקודמים (קלוריות שנרשמו · צעדים · קלוריות פעילות):");
  for (let i = 1; i <= 7; i++) {
    const d = addDays(today, -i);
    const dt = totals(meals, d);
    const dh = health.find((x) => x.day === d);
    lines.push(
      `  ${d}: ${dt.list.length ? dt.kcal : "לא נרשם"} · ${dh?.steps ?? "אין"} · ${dh?.active_kcal ?? "אין"}`,
    );
  }

  if (weights.length) {
    const recent = weights.slice(-12).map((w) => `${w.day}: ${w.kg}`).join(", ");
    lines.push(`שקילות אחרונות: ${recent}`);
    const avg = (from: number, to: number) => {
      const a = weights.filter((w) => w.day > addDays(today, -from) && w.day <= addDays(today, -to));
      return a.length ? a.reduce((s, w) => s + Number(w.kg), 0) / a.length : null;
    };
    const a1 = avg(7, 0), a2 = avg(14, 7);
    if (a1 != null && a2 != null) {
      lines.push(`ממוצע 7 ימים אחרונים ${a1.toFixed(1)} מול 7 הקודמים ${a2.toFixed(1)} (שינוי ${(a1 - a2).toFixed(1)}).`);
    }
  } else lines.push("שקילות: אין עדיין.");

  if (notes.length) {
    lines.push("מה שזכור עליה:");
    for (const n of notes.slice(-40)) lines.push(`  - ${n.note}`);
  }
  return lines.join("\n");
}

async function runTool(store: Store, name: string, input: Row, today: string): Promise<string> {
  const dayOf = (d: unknown) => (typeof d === "string" && DAY_RE.test(d) && d <= addDays(today, 1) ? d : today);
  if (name === "log_meal") {
    const kcal = num(input.kcal, 0, 6000);
    const description = String(input.description || "").slice(0, 300);
    if (kcal == null || !description) return "שגיאה: חסר תיאור או קלוריות.";
    const day = dayOf(input.day);
    const row = await store.addMeal({
      day,
      description,
      kcal: Math.round(kcal),
      protein_g: num(input.protein_g, 0, 500) ?? 0,
      carbs_g: num(input.carbs_g, 0, 1000),
      fat_g: num(input.fat_g, 0, 500),
    });
    const prof = await store.getProfile();
    const t = totals(await store.listMeals(day, day), day);
    const target = prof ? targetFor(prof.plan, day) : 0;
    return `נרשם, מזהה ${row.id}. לידיעתך, לא להקראה: ב ${day} נאכלו ${t.kcal} מתוך ${target} קלוריות, חלבון ${t.protein} מתוך ${prof?.plan?.protein_target ?? "?"} גרם.`;
  }
  if (name === "delete_meal") {
    const id = num(input.id, 1, 1e12);
    if (id == null) return "שגיאה: מזהה לא תקין.";
    await store.deleteMeal(id);
    return "נמחק.";
  }
  if (name === "log_weight") {
    const kg = num(input.kg, 30, 300);
    if (kg == null) return "שגיאה: משקל לא תקין.";
    const day = dayOf(input.day);
    await store.upsertWeight(day, Math.round(kg * 10) / 10, "manual");
    return `נרשם ${kg} ק״ג ב ${day}.`;
  }
  if (name === "log_water") {
    const ml = num(input.ml, -2000, 3000);
    if (ml == null || ml === 0) return "שגיאה: כמות לא תקינה.";
    const total = await addWater(store, today, ml);
    return `נרשם. לידיעתך: מים היום ${total} מ״ל.`;
  }
  if (name === "set_targets") {
    const prof = await store.getProfile();
    if (!prof) return "שגיאה: אין פרופיל.";
    const plan = { ...prof.plan };
    const floor = Number(plan.floor) || 1200;
    const changed: string[] = [];
    const kcal = num(input.kcal_target, 800, 5000);
    if (kcal != null) {
      plan.kcal_target = Math.max(floor, Math.round(kcal / 10) * 10);
      changed.push(`קלוריות ${plan.kcal_target}${kcal < floor ? " (הועלה לרצפה)" : ""}`);
    }
    const protein = num(input.protein_target, 40, 250);
    if (protein != null) {
      plan.protein_target = Math.round(protein);
      changed.push(`חלבון ${plan.protein_target}`);
    }
    const tw = num(input.target_weight_kg, 35, 250);
    if (tw != null) {
      const hM = Number(prof.data.height_cm) / 100;
      const minKg = hM > 0 ? 18.5 * hM * hM : 0;
      if (tw < minKg) return `לא עודכן: משקל יעד ${tw} מתחת לטווח הבריא לגובה שלה (מינימום ${minKg.toFixed(1)}).`;
      plan.target_weight_kg = Math.round(tw * 10) / 10;
      changed.push(`משקל יעד ${plan.target_weight_kg}`);
    }
    const rate = num(input.weekly_rate_kg, 0, 1);
    if (rate != null) {
      plan.weekly_rate_kg = rate;
      changed.push(`קצב ${rate} ק״ג לשבוע`);
    }
    const fri = num(input.friday_kcal, 800, 5000), sat = num(input.saturday_kcal, 800, 5000);
    if (fri != null) {
      plan.fri_kcal = Math.max(floor, Math.round(fri / 10) * 10);
      changed.push(`שישי ${plan.fri_kcal}`);
    }
    if (sat != null) {
      plan.sat_kcal = Math.max(floor, Math.round(sat / 10) * 10);
      changed.push(`שבת ${plan.sat_kcal}`);
    }
    if (!changed.length) return "לא נמסר שום ערך לעדכון.";
    await store.saveProfile(prof.data, plan);
    return `עודכן: ${changed.join(", ")}.`;
  }
  if (name === "save_food") {
    const fname = String(input.name || "").trim().slice(0, 80);
    const kcal = num(input.kcal, 0, 5000);
    if (!fname || kcal == null) return "שגיאה: חסר שם או קלוריות.";
    const row = await store.saveFood({
      name: fname,
      per: String(input.per || "100 גרם").trim().slice(0, 60),
      kcal: Math.round(kcal * 10) / 10,
      protein_g: num(input.protein_g, 0, 500),
      carbs_g: num(input.carbs_g, 0, 1000),
      fat_g: num(input.fat_g, 0, 500),
      note: String(input.note || "").trim().slice(0, 500) || null,
    });
    return `נשמר ברשימת המאכלים שלה (מזהה ${row.id}): ${fname}, ${row.kcal} קלוריות ל ${row.per}.`;
  }
  if (name === "delete_food") {
    const id = num(input.id, 1, 1e12);
    if (id == null) return "שגיאה: מזהה לא תקין.";
    await store.deleteFood(id);
    return "נמחק מהרשימה.";
  }
  if (name === "lookup") {
    const body = await store.getKnowledge(String(input.slug || "").trim());
    return body || "אין נושא כזה ברשימה.";
  }
  if (name === "remember") {
    const note = String(input.note || "").slice(0, 400);
    if (!note) return "שגיאה: הערה ריקה.";
    await store.addNote(note);
    return "נשמר.";
  }
  return "כלי לא מוכר.";
}

async function chat(deps: Deps, body: Row, today: string): Promise<Row> {
  const { store } = deps;
  let text = String(body.text || "").trim().slice(0, 4000);
  // A voice note: turn it into text first, then treat it like any typed message.
  const voice = body.audio;
  if (!text && voice && typeof voice.data === "string" && voice.data.length < 8_000_000 && /^audio\//.test(String(voice.media_type))) {
    if (!deps.transcribe) throw new HttpError(503, "no_transcribe_key", "הקלטות עוד לא הופעלו בשרת");
    text = (await deps.transcribe({ media_type: String(voice.media_type), data: voice.data })).slice(0, 4000);
    if (!text) throw new HttpError(422, "empty_audio", "לא הצלחתי לשמוע מה נאמר. נסי להקליט שוב.");
  }
  const img = body.image;
  const image = img && typeof img.data === "string" && img.data.length < 7_000_000 &&
      /^image\/(jpeg|png|webp|gif)$/.test(String(img.media_type))
    ? { media_type: String(img.media_type), data: img.data as string }
    : null;
  if (!text && !image) throw new HttpError(400, "empty", "אין הודעה");
  const prof = await store.getProfile();
  if (!prof) throw new HttpError(400, "no_profile", "צריך למלא פרופיל קודם");

  const [history, meals, weights, health, notes] = await Promise.all([
    // Enough to hold a whole day of talk: "like the salad I made this morning" has to still be in view at dinner.
    store.listMessages(30),
    store.listMeals(addDays(today, -7), today),
    store.listWeights(addDays(today, -120)),
    store.listHealth(addDays(today, -7)),
    store.listNotes(),
  ]);
  const messages: Row[] = history.map((m) => ({
    role: m.role,
    content: m.text + (m.had_image ? "\n[צורפה תמונה]" : ""),
  }));
  while (messages.length && messages[0].role !== "user") messages.shift();

  const userText = text || "זה מה שאכלתי. תעריך ותרשום בבקשה.";
  const content: Row[] = [];
  if (image) content.push({ type: "image", source: { type: "base64", media_type: image.media_type, data: image.data } });
  content.push({ type: "text", text: userText });
  messages.push({ role: "user", content });

  // Stable blocks first (cached), today's numbers last.
  const playbook = String((await store.getConfig("playbook"))?.text || "").trim();
  // The way the coach talks can be tuned in the database without a deploy; the text above is the default.
  const custom = String((await store.getConfig("coach_prompt"))?.text || "").trim();
  const system: Row[] = [{ type: "text", text: custom || COACH_PROMPT }];
  if (playbook) system.push({ type: "text", text: "ההסכמות עם המשתמשת\n\n" + playbook });
  // Heavier knowledge stays in the database. A topic is spelled out only on the weekdays it is marked for
  // (the Shabbat rules from Thursday to Saturday); otherwise the coach sees one line and can ask for it.
  const topics = await store.listKnowledge();
  if (topics.length) {
    const weekday = new Date(today + "T12:00:00Z").getUTCDay();
    const open = topics.filter((k) => Array.isArray(k.auto_days) && k.auto_days.includes(weekday));
    const closed = topics.filter((k) => !open.includes(k));
    for (const k of open) {
      const body = await store.getKnowledge(k.slug);
      if (body) system.push({ type: "text", text: `${k.title}\n\n${body}` });
    }
    if (closed.length) {
      system.push({
        type: "text",
        text: "ידע לשליפה עם lookup, רק כשהשיחה נוגעת בנושא:\n" +
          closed.map((k) => `- ${k.slug} · ${k.title}: ${k.summary}`).join("\n"),
      });
    }
  }
  const foods = await store.listFoods();
  if (foods.length) system.push({ type: "text", text: foodsBlock(foods) });
  // One hour instead of the default five minutes: her messages come in sittings spread over the day.
  system[system.length - 1].cache_control = { type: "ephemeral", ttl: "1h" };
  system.push({
    type: "text",
    text: snapshot(prof, today, String(body.now || "").slice(0, 60), meals, weights, health, notes),
  });
  if (body.watch) {
    system.push({
      type: "text",
      text: "ההודעה הזו נאמרה לשעון ותוצג על מסך קטן. לענות ב 1 עד 2 משפטים קצרים, בלי כוכביות, בלי רשימות ובלי שורות ריקות.",
    });
  }

  const parts: string[] = [];
  const usage = { calls: 0, input: 0, cache_write: 0, cache_read: 0, output: 0 };
  for (let turn = 0; turn < 6; turn++) {
    const res = await deps.callModel({ model: deps.model, max_tokens: 1500, system, tools: TOOLS, messages });
    const u = res.usage || {};
    usage.calls++;
    usage.input += u.input_tokens || 0;
    usage.cache_write += u.cache_creation_input_tokens || 0;
    usage.cache_read += u.cache_read_input_tokens || 0;
    usage.output += u.output_tokens || 0;
    const blocks: Row[] = Array.isArray(res.content) ? res.content : [];
    for (const b of blocks) if (b.type === "text" && b.text?.trim()) parts.push(b.text.trim());
    if (res.stop_reason !== "tool_use") break;
    messages.push({ role: "assistant", content: blocks });
    const results: Row[] = [];
    for (const b of blocks) {
      if (b.type !== "tool_use") continue;
      let out: string;
      try {
        out = await runTool(store, b.name, b.input || {}, today);
      } catch (e) {
        out = "שגיאה בביצוע: " + (e as Error).message;
      }
      results.push({ type: "tool_result", tool_use_id: b.id, content: out });
    }
    messages.push({ role: "user", content: results });
  }

  try {
    await store.addUsage(today, usage);
  } catch (e) {
    console.error("usage log failed", e); // never let bookkeeping break an answer
  }
  const reply = parts.join("\n\n") || "לא הצלחתי לנסח תשובה, נסי שוב.";
  await store.addMessage("user", text || "📷", !!image);
  await store.addMessage("assistant", reply, false);
  return { reply, state: await buildState(store, today) };
}

// ---------- model call ----------

export function anthropicCaller(getKey: () => string | undefined) {
  return async (body: Row): Promise<Row> => {
    const key = getKey();
    if (!key) throw new HttpError(503, "no_api_key", "עוד לא הוגדר מפתח API של Anthropic בשרת");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error("anthropic error", r.status, JSON.stringify(data).slice(0, 500));
      const code = r.status === 401 ? "bad_api_key" : r.status === 429 || r.status === 529 ? "busy" : "model_error";
      const msg = code === "bad_api_key"
        ? "מפתח ה API לא תקין"
        : code === "busy"
        ? "קלוד עמוס כרגע, נסי שוב בעוד רגע"
        : "שגיאה בפנייה לקלוד: " + (data?.error?.message || r.status);
      throw new HttpError(502, code, msg);
    }
    return data;
  };
}

type Audio = { media_type: string; data: string };

function audioFile(audio: Audio): { blob: Blob; name: string } {
  const bytes = Uint8Array.from(atob(audio.data), (c) => c.charCodeAt(0));
  const t = audio.media_type;
  const ext = t.includes("webm") ? "webm" : t.includes("ogg") ? "ogg" : t.includes("wav") ? "wav" : "m4a";
  return { blob: new Blob([bytes], { type: t }), name: "voice." + ext };
}

const NO_TRANSCRIBE_KEY =
  "הקלטות עוד לא הופעלו: חסר בשרת מפתח לתמלול. בינתיים אפשר להכתיב עם המיקרופון של המקלדת.";

// Speech to text for voice notes, through ElevenLabs Scribe.
export function elevenTranscriber(getKey: () => string | undefined, model: string) {
  return async (audio: Audio): Promise<string> => {
    const key = getKey();
    if (!key) throw new HttpError(503, "no_transcribe_key", NO_TRANSCRIBE_KEY);
    const f = audioFile(audio);
    const form = new FormData();
    form.append("file", f.blob, f.name);
    form.append("model_id", model);
    form.append("language_code", "he");
    form.append("tag_audio_events", "false");
    const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": key },
      body: form,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error("transcribe error", r.status, JSON.stringify(data).slice(0, 500));
      const why = data?.detail?.message || (typeof data?.detail === "string" ? data.detail : "") || r.status;
      throw new HttpError(502, "transcribe_error", "התמלול נכשל: " + why);
    }
    return String(data.text || "").trim();
  };
}

// The same, through OpenAI's transcription endpoint.
export function openaiTranscriber(getKey: () => string | undefined, model: string) {
  return async (audio: Audio): Promise<string> => {
    const key = getKey();
    if (!key) throw new HttpError(503, "no_transcribe_key", NO_TRANSCRIBE_KEY);
    const f = audioFile(audio);
    const form = new FormData();
    form.append("file", f.blob, f.name);
    form.append("model", model);
    form.append("language", "he");
    const r = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: form,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error("transcribe error", r.status, JSON.stringify(data).slice(0, 500));
      throw new HttpError(502, "transcribe_error", "התמלול נכשל: " + (data?.error?.message || r.status));
    }
    return String(data.text || "").trim();
  };
}

// ---------- request handling ----------

async function requireSession(req: Request, store: Store): Promise<string> {
  const token = (req.headers.get("x-coach-session") || "").trim();
  if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError(401, "unauthorized", "נדרשת כניסה");
  const h = await sha256(token);
  if (!(await store.hasSession(h))) throw new HttpError(401, "unauthorized", "נדרשת כניסה");
  return h;
}

async function newSession(store: Store): Promise<string> {
  const token = randomHex(32);
  await store.addSession(await sha256(token));
  return token;
}

async function route(req: Request, deps: Deps): Promise<Row> {
  const { store } = deps;
  let body: Row;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, "bad_json", "בקשה לא תקינה");
  }
  // The iOS Shortcut is typed by hand on a phone keyboard: forgive capital letters and stray spaces.
  for (const k of Object.keys(body)) {
    const low = k.trim().toLowerCase();
    if (low !== k && body[low] === undefined) body[low] = body[k];
  }
  const action = String(body.action || "").trim().toLowerCase();

  // --- no session needed ---
  if (action === "status") {
    return { configured: !!(await store.getConfig("passcode")) };
  }

  if (action === "setup") {
    if (await store.getConfig("passcode")) throw new HttpError(409, "already_configured", "כבר הוגדר קוד כניסה");
    const code = String(body.code || "");
    if (code.length < 6 || code.length > 100) throw new HttpError(400, "weak_code", "הקוד צריך להיות באורך 6 תווים לפחות");
    const salt = randomHex(16);
    await store.setConfig("passcode", { salt, hash: await hashCode(code, salt) });
    await store.setConfig("health_token", { token: randomHex(24) });
    return { session: await newSession(store) };
  }

  if (action === "login") {
    const pass = await store.getConfig("passcode");
    if (!pass) throw new HttpError(409, "not_configured", "עוד לא הוגדר קוד");
    const fails = (await store.getConfig("login_fails")) || { count: 0, until: 0 };
    if (fails.until > Date.now()) throw new HttpError(429, "locked", "יותר מדי ניסיונות. נסי שוב בעוד רבע שעה");
    const good = sameString(await hashCode(String(body.code || ""), pass.salt), pass.hash);
    if (!good) {
      const count = (fails.count || 0) + 1;
      await store.setConfig("login_fails", count >= 5 ? { count: 0, until: Date.now() + 15 * 60_000 } : { count, until: 0 });
      throw new HttpError(401, "wrong_code", "קוד שגוי");
    }
    if (fails.count) await store.setConfig("login_fails", { count: 0, until: 0 });
    return { session: await newSession(store) };
  }

  if (action === "health") {
    const cfg = await store.getConfig("health_token");
    const token = String(body.token || "").trim();
    if (!cfg?.token || !sameString(token, cfg.token)) throw new HttpError(401, "bad_token", "bad token");
    const prof = await store.getProfile();
    const day = typeof body.day === "string" && DAY_RE.test(body.day)
      ? body.day
      : dayInZone(prof?.data?.tz || "Asia/Jerusalem");
    const fields: Row = {};
    const put = (k: string, v: number | null, max: number) => {
      if (v != null && v >= 0 && v <= max) fields[k] = Math.round(v);
    };
    put("steps", sumOf(body.steps), 200_000);
    put("active_kcal", sumOf(body.active), 20_000);
    put("resting_kcal", sumOf(body.resting), 20_000);
    put("exercise_min", sumOf(body.exercise), 1440);
    put("resting_hr", lastOf(body.rhr), 250);
    if (Object.keys(fields).length) await store.upsertHealth(day, fields);
    const kg = lastOf(body.weight);
    let weight: number | null = null;
    if (kg != null && kg >= 30 && kg <= 300) {
      weight = Math.round(kg * 10) / 10;
      const existing = (await store.listWeights(day)).find((w) => w.day === day);
      if (!existing || existing.source === "health") await store.upsertWeight(day, weight, "health");
    }
    return { ok: true, day, saved: { ...fields, ...(weight != null ? { weight } : {}) } };
  }

  if (action === "ask") {
    // A spoken question from a Shortcut on the Apple Watch: same token as the health sync, plain text back.
    const cfg = await store.getConfig("health_token");
    const token = String(body.token || "").trim();
    if (!cfg?.token || !sameString(token, cfg.token)) throw new HttpError(401, "bad_token", "bad token");
    try {
      const prof = await store.getProfile();
      const tz = prof?.data?.tz || "Asia/Jerusalem";
      let now = "";
      try {
        now = new Intl.DateTimeFormat("he-IL", { timeZone: tz, weekday: "long", hour: "2-digit", minute: "2-digit" }).format(new Date());
      } catch { /* an unknown time zone only costs the coach the time of day */ }
      const out = await chat(deps, { text: body.text, now, watch: true }, dayInZone(tz));
      return { __text: out.reply };
    } catch (e) {
      if (e instanceof HttpError) return { __text: e.message };
      throw e;
    }
  }

  // --- everything below needs a session ---
  const sessionHash = await requireSession(req, store);
  const today = typeof body.today === "string" && DAY_RE.test(body.today) ? body.today : dayInZone("Asia/Jerusalem");

  switch (action) {
    case "state":
      return buildState(store, today);

    case "save_profile": {
      const p = body.profile || {}, plan = body.plan || {};
      const height = num(p.height_cm, 120, 230), weight = num(p.weight_kg, 30, 300);
      const kcal = num(plan.kcal_target, 800, 5000);
      if (height == null || weight == null || kcal == null) throw new HttpError(400, "bad_profile", "חסרים נתונים בפרופיל");
      const floor = p.sex === "m" ? 1500 : 1200;
      const data = {
        name: String(p.name || "").slice(0, 40),
        sex: p.sex === "m" ? "m" : "f",
        birth_year: num(p.birth_year, 1920, 2015),
        height_cm: height,
        weight_kg: weight,
        activity: ["sedentary", "light", "moderate", "high"].includes(p.activity) ? p.activity : "light",
        condition: ["none", "pregnant", "nursing", "medical"].includes(p.condition) ? p.condition : "none",
        prefs: String(p.prefs || "").slice(0, 600),
        tz: String(p.tz || "Asia/Jerusalem").slice(0, 60),
      };
      const prev = await store.getProfile();
      const cleanPlan = {
        kcal_target: Math.max(floor, Math.round(kcal)),
        protein_target: Math.round(num(plan.protein_target, 40, 250) ?? 90),
        target_weight_kg: num(plan.target_weight_kg, 35, 250) ?? weight,
        weekly_rate_kg: num(plan.weekly_rate_kg, 0, 1) ?? 0.5,
        tdee: Math.round(num(plan.tdee, 800, 6000) ?? 0),
        bmr: Math.round(num(plan.bmr, 600, 4000) ?? 0),
        floor,
        fri_kcal: num(plan.fri_kcal, floor, 5000),
        sat_kcal: num(plan.sat_kcal, floor, 5000),
        water_ml: 2000,
        start_weight_kg: prev?.plan?.start_weight_kg ?? weight,
        start_day: prev?.plan?.start_day ?? today,
      };
      await store.saveProfile(data, cleanPlan);
      if (!prev) await store.upsertWeight(today, weight, "manual");
      return buildState(store, today);
    }

    case "log_weight": {
      const kg = num(body.kg, 30, 300);
      const day = typeof body.day === "string" && DAY_RE.test(body.day) ? body.day : today;
      if (kg == null) throw new HttpError(400, "bad_weight", "משקל לא תקין");
      await store.upsertWeight(day, Math.round(kg * 10) / 10, "manual");
      return buildState(store, today);
    }

    case "delete_meal": {
      const id = num(body.id, 1, 1e12);
      if (id == null) throw new HttpError(400, "bad_id", "מזהה לא תקין");
      await store.deleteMeal(id);
      return buildState(store, today);
    }

    case "delete_food": {
      const id = num(body.id, 1, 1e12);
      if (id == null) throw new HttpError(400, "bad_id", "מזהה לא תקין");
      await store.deleteFood(id);
      return buildState(store, today);
    }

    case "add_water": {
      const ml = num(body.ml, -2000, 3000);
      if (ml == null || ml === 0) throw new HttpError(400, "bad_water", "כמות לא תקינה");
      await addWater(store, today, ml);
      return buildState(store, today);
    }

    case "prefill":
      return { prefill: (await store.getConfig("prefill")) || null };

    case "chat":
      return chat(deps, body, today);

    case "health_token": {
      const cfg = await store.getConfig("health_token");
      return { token: cfg?.token || "" };
    }

    case "logout":
      await store.deleteSession(sessionHash);
      return { ok: true };

    default:
      throw new HttpError(400, "unknown_action", "פעולה לא מוכרת");
  }
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const out = await route(req, deps);
    if (typeof out.__text === "string") {
      return new Response(out.__text, { headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });
    }
    return json(out);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status);
    console.error("coach error", e);
    return json({ error: "server_error", message: "שגיאת שרת, נסי שוב" }, 500);
  }
}
