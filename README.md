# Nutrition coach

A private, single-user phone app (PWA): a Claude-powered nutrition coach with calorie, protein, water and weight tracking, and a daily sync from Apple Watch through an iOS Shortcut.

- `docs/` · the app itself (static files, served by GitHub Pages).
- `supabase/functions/coach/` · the backend, one Supabase Edge Function. `core.ts` holds all the logic, `index.ts` wires it to Postgres and the Claude API.
- `supabase/migrations/` · the database schema. Every table has RLS on with no policies, so only the function can read it.
- `dev/server.ts` · local dev server that runs the same backend logic on an in-memory store.

## Run locally

    node dev/server.ts

Then open http://localhost:4173. Without `ANTHROPIC_API_KEY` in the environment a scripted stand-in answers instead of Claude.

## Backend secrets

Set in the Supabase project, under Edge Functions → Secrets:

- `ANTHROPIC_API_KEY` · required for the coach chat.
- `COACH_MODEL` · optional, defaults to `claude-sonnet-5-5`.
- `ELEVENLABS_API_KEY` or `OPENAI_API_KEY` · optional, turns on voice notes (speech to text). ElevenLabs wins when both are set. `TRANSCRIBE_MODEL` overrides the model (defaults: `scribe_v2`, `gpt-transcribe`).

No personal data lives in this repository. The profile, the agreements with the coach and all logs are in the database.
