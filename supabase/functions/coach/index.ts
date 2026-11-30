// Supabase Edge Function entry: wires the coach logic (core.ts) to Postgres and to the Claude API.
// Secrets: ANTHROPIC_API_KEY (the coach). For voice notes, ELEVENLABS_API_KEY or OPENAI_API_KEY
// (ElevenLabs wins when both are set). COACH_MODEL and TRANSCRIBE_MODEL are optional overrides.
import { createClient } from "npm:@supabase/supabase-js@2";
import { anthropicCaller, elevenTranscriber, handle, openaiTranscriber, type Row, type Store } from "./core.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function ok<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

const numify = (rows: Row[], keys: string[]) =>
  rows.map((r) => {
    const o = { ...r };
    for (const k of keys) if (o[k] != null) o[k] = Number(o[k]);
    return o;
  });

const store: Store = {
  async getConfig(key) {
    const row = ok(await sb.from("app_config").select("value").eq("key", key).maybeSingle());
    return row?.value ?? null;
  },
  async setConfig(key, value) {
    ok(await sb.from("app_config").upsert({ key, value, updated_at: new Date().toISOString() }));
  },
  async addSession(hash) {
    ok(await sb.from("sessions").insert({ token_hash: hash }));
  },
  async hasSession(hash) {
    const row = ok(await sb.from("sessions").select("token_hash").eq("token_hash", hash).maybeSingle());
    return !!row;
  },
  async deleteSession(hash) {
    ok(await sb.from("sessions").delete().eq("token_hash", hash));
  },
  async getProfile() {
    const row = ok(await sb.from("profile").select("data, plan").eq("id", 1).maybeSingle());
    return row ? { data: row.data, plan: row.plan } : null;
  },
  async saveProfile(data, plan) {
    ok(await sb.from("profile").upsert({ id: 1, data, plan, updated_at: new Date().toISOString() }));
  },
  async upsertWeight(day, kg, source) {
    ok(await sb.from("weights").upsert({ day, kg, source }));
  },
  async listWeights(fromDay) {
    const rows = ok(await sb.from("weights").select("day, kg, source").gte("day", fromDay).order("day"));
    return numify(rows ?? [], ["kg"]);
  },
  async addMeal(meal) {
    const row = ok(await sb.from("meals").insert(meal).select().single());
    return numify([row], ["protein_g", "carbs_g", "fat_g"])[0];
  },
  async deleteMeal(id) {
    ok(await sb.from("meals").delete().eq("id", id));
  },
  async listMeals(fromDay, toDay) {
    const rows = ok(
      await sb.from("meals").select("id, day, eaten_at, description, kcal, protein_g, carbs_g, fat_g")
        .gte("day", fromDay).lte("day", toDay).order("eaten_at"),
    );
    return numify(rows ?? [], ["protein_g", "carbs_g", "fat_g"]);
  },
  async upsertHealth(day, fields) {
    ok(await sb.from("health_daily").upsert({ day, ...fields, updated_at: new Date().toISOString() }));
  },
  async listHealth(fromDay) {
    return ok(await sb.from("health_daily").select("*").gte("day", fromDay).order("day")) ?? [];
  },
  async addMessage(role, text, hadImage) {
    ok(await sb.from("messages").insert({ role, text, had_image: hadImage }));
  },
  async listMessages(limit) {
    const rows = ok(
      await sb.from("messages").select("id, created_at, role, text, had_image").order("id", { ascending: false }).limit(limit),
    );
    return (rows ?? []).reverse();
  },
  async addNote(note) {
    ok(await sb.from("notes").insert({ note }));
  },
  async listNotes() {
    return ok(await sb.from("notes").select("id, note").order("id")) ?? [];
  },
  async listFoods() {
    const rows = ok(await sb.from("foods").select("id, name, per, kcal, protein_g, carbs_g, fat_g, note").order("name"));
    return numify(rows ?? [], ["kcal", "protein_g", "carbs_g", "fat_g"]);
  },
  async saveFood(food) {
    const row = ok(
      await sb.from("foods").upsert({ ...food, updated_at: new Date().toISOString() }, { onConflict: "name" }).select().single(),
    );
    return numify([row], ["kcal", "protein_g", "carbs_g", "fat_g"])[0];
  },
  async deleteFood(id) {
    ok(await sb.from("foods").delete().eq("id", id));
  },
  async listKnowledge() {
    return ok(await sb.from("knowledge").select("slug, title, summary, auto_days").order("slug")) ?? [];
  },
  async getKnowledge(slug) {
    const row = ok(await sb.from("knowledge").select("body").eq("slug", slug).maybeSingle());
    return row?.body ?? null;
  },
  async addUsage(day, u) {
    const row = ok(await sb.from("usage_daily").select("*").eq("day", day).maybeSingle());
    ok(
      await sb.from("usage_daily").upsert({
        day,
        calls: (row?.calls ?? 0) + u.calls,
        input_tokens: (row?.input_tokens ?? 0) + u.input,
        cache_write_tokens: (row?.cache_write_tokens ?? 0) + u.cache_write,
        cache_read_tokens: (row?.cache_read_tokens ?? 0) + u.cache_read,
        output_tokens: (row?.output_tokens ?? 0) + u.output,
      }),
    );
  },
};

const deps = {
  store,
  callModel: anthropicCaller(() => Deno.env.get("ANTHROPIC_API_KEY")),
  model: Deno.env.get("COACH_MODEL") || "claude-sonnet-5-5",
  transcribe: (audio: { media_type: string; data: string }) =>
    Deno.env.get("ELEVENLABS_API_KEY")
      ? elevenTranscriber(() => Deno.env.get("ELEVENLABS_API_KEY"), Deno.env.get("TRANSCRIBE_MODEL") || "scribe_v2")(audio)
      : openaiTranscriber(() => Deno.env.get("OPENAI_API_KEY"), Deno.env.get("TRANSCRIBE_MODEL") || "gpt-transcribe")(audio),
};

Deno.serve((req: Request) => handle(req, deps));
