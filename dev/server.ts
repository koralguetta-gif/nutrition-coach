// Local dev server: serves docs/ and runs the real backend logic (core.ts) on an in-memory store.
// With ANTHROPIC_API_KEY set it talks to Claude; without it, a scripted stand-in answers so the UI can be tested.
//   node dev/server.ts
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { anthropicCaller, handle, type Row, type Store } from "../supabase/functions/coach/core.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "docs");
const PORT = Number(process.env.PORT) || 4173;

const db = {
  config: new Map<string, any>(),
  sessions: new Set<string>(),
  profile: null as { data: Row; plan: Row } | null,
  weights: new Map<string, Row>(),
  meals: [] as Row[],
  health: new Map<string, Row>(),
  messages: [] as Row[],
  notes: [] as Row[],
  foods: [] as Row[],
  seq: 1,
};

const store: Store = {
  async getConfig(k) { return db.config.get(k) ?? null; },
  async setConfig(k, v) { db.config.set(k, v); },
  async addSession(h) { db.sessions.add(h); },
  async hasSession(h) { return db.sessions.has(h); },
  async deleteSession(h) { db.sessions.delete(h); },
  async getProfile() { return db.profile; },
  async saveProfile(data, plan) { db.profile = { data, plan }; },
  async upsertWeight(day, kg, source) { db.weights.set(day, { day, kg, source }); },
  async listWeights(from) { return [...db.weights.values()].filter((w) => w.day >= from).sort((a, b) => a.day.localeCompare(b.day)); },
  async addMeal(m) { const row = { id: db.seq++, eaten_at: new Date().toISOString(), ...m }; db.meals.push(row); return row; },
  async deleteMeal(id) { db.meals = db.meals.filter((m) => m.id !== id); },
  async listMeals(from, to) { return db.meals.filter((m) => m.day >= from && m.day <= to); },
  async upsertHealth(day, f) { db.health.set(day, { ...(db.health.get(day) || {}), day, ...f, updated_at: new Date().toISOString() }); },
  async listHealth(from) { return [...db.health.values()].filter((h) => h.day >= from).sort((a, b) => a.day.localeCompare(b.day)); },
  async addMessage(role, text, had_image) { db.messages.push({ id: db.seq++, created_at: new Date().toISOString(), role, text, had_image }); },
  async listMessages(limit) { return db.messages.slice(-limit); },
  async addNote(note) { db.notes.push({ id: db.seq++, note }); },
  async listNotes() { return db.notes; },
  async listFoods() { return [...db.foods].sort((a, b) => a.name.localeCompare(b.name)); },
  async saveFood(food) {
    const old = db.foods.find((f) => f.name === food.name);
    if (old) return Object.assign(old, food);
    const row = { id: db.seq++, ...food };
    db.foods.push(row);
    return row;
  },
  async deleteFood(id) { db.foods = db.foods.filter((f) => f.id !== id); },
  async listKnowledge() { return []; },
  async getKnowledge() { return null; },
  async addUsage() {},
};

// Scripted stand-in for Claude: logs a meal when the message says "אכלתי", otherwise answers plainly.
async function fakeModel(body: Row): Promise<Row> {
  const last = body.messages[body.messages.length - 1];
  const blocks: Row[] = Array.isArray(last.content) ? last.content : [{ type: "text", text: last.content }];
  const toolResult = blocks.find((b) => b.type === "tool_result");
  if (toolResult) return { stop_reason: "end_turn", content: [{ type: "text", text: "רשמתי. " + toolResult.content }] };
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join(" ");
  if (text.includes("תשמור")) {
    return {
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "toolu_food", name: "save_food", input: { name: "גבינה לבנה 5% (בדיקה)", per: "100 גרם", kcal: 96, protein_g: 9.5, note: "גביע של 250 גרם" } }],
    };
  }
  if (text.includes("אכלתי") || blocks.some((b) => b.type === "image")) {
    return {
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "toolu_dev", name: "log_meal", input: { description: "חביתה מ 2 ביצים עם ירקות וקוטג׳", kcal: 380, protein_g: 28 } }],
    };
  }
  return { stop_reason: "end_turn", content: [{ type: "text", text: "(מצב בדיקה, בלי קלוד) קיבלתי: **" + text + "**\nאפשרי, בערך 650 קלוריות." }] };
}

const callModel = process.env.ANTHROPIC_API_KEY ? anthropicCaller(() => process.env.ANTHROPIC_API_KEY) : fakeModel;
const deps = {
  store,
  callModel,
  model: process.env.COACH_MODEL || "claude-sonnet-5-5",
  transcribe: async () => "אכלתי חביתה עם ירקות (תמלול בדיקה)",
};

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
};

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname === "/api") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const request = new Request("http://localhost/api", {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
      });
      const response = await handle(request, deps);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = path.join(root, path.normalize(rel));
    if (!file.startsWith(root)) throw new Error("outside root");
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
}).listen(PORT, () => console.log(`coach dev server on http://localhost:${PORT}` + (process.env.ANTHROPIC_API_KEY ? " (Claude)" : " (scripted stand-in)")));
