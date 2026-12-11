# CLAUDE.md: AI setup notes

This project was built by pair-programming with an AI coding assistant (Claude Code, in VS Code). This file holds
the instructions it worked from and the project rules any future AI session should follow. The original prompt is
reproduced verbatim at the end.

## How the AI was used
- **Phased build:** the work was split into phases 0–9. After each phase the assistant stopped, and I reviewed,
  tested, and committed before moving on.
- **Verification:** the assistant checked its own work with type-checks, lint/build, and scratch scripts that hit
  the real Supabase and Gemini APIs. These included end-to-end runs with a temporary test user, which was deleted
  afterwards. I tested each phase in the browser.

## Rules for AI assistants working in this repo
- Keep code simple, readable, and conventional; no LangChain/LlamaIndex. The RAG pipeline is hand-written in
  `server/src/rag/`.
- **Privacy:** every query in `server/` uses the service-role client, which bypasses RLS, so it **must** filter by
  `req.userId`. Never put the service-role key in `/web`.
- **Server imports:** relative imports in `server/src` must end in `.js` (`NodeNext` ESM). Vercel runs the
  compiled output on plain Node.
- **Vercel entrypoint:** `server/src/app.ts` (default-exported app). The local starter is `server/src/local.ts`;
  don't rename it to `index.ts`/`server.ts`, or Vercel may pick it up.
- **`typeRoots` in `server/tsconfig.json`** is a workaround for vercel/vercel#17846. Don't remove it.
- **Database changes** go in `server/sql/schema.sql`, which must stay re-runnable. New tables need explicit
  `GRANT`s, because Supabase no longer grants table privileges automatically.
- **Chat model:** `gemini-3.5-flash` (2.5 Flash is unavailable to new API keys), with thinking turned off so the
  500-token output budget goes to the answer. It can be overridden with `GEMINI_CHAT_MODEL`.
- **Next.js:** this is a newer Next.js than most training data. Read `web/AGENTS.md` and
  `web/node_modules/next/dist/docs/` before changing framework code.

## Commands
```bash
cd server && pnpm dev         # API on :4000
cd server && pnpm typecheck
cd web && pnpm dev            # UI on :3000
cd web && pnpm lint && pnpm build
```

---

## Original prompt (verbatim)

```markdown
# Role
You are my pair programmer. I'm new to AI engineering. Keep code simple, readable, and conventional. Prefer well-known libraries over clever abstractions. Stop after each phase so I can review, test, and commit.

# Output discipline (for you, the assistant)
- No preambles, recaps, apologies, or closing remarks.
- Show only changed files or diffs, not unchanged code.
- After each phase: max 5 plain-English bullets on what you built and why, plus a git commit message.
- Don't re-explain earlier phases.
- Don't print full file trees, logs, or package lists unless I ask.
- Ask at most 1–2 questions, and only when you're blocked.
- One phase per reply. Stop when it's done.
- If something fails, show the error and a minimal fix. Don't silently rewrite large parts.
- Don't add features beyond this prompt.

# Project
"Chat With Your Documents": a RAG app where users sign up, upload documents (mainly long PDFs with tables), and ask questions. Answers must be grounded and cited. This is a take-home assignment due in under 24 hours, so ship a small, working v1.

# Fixed constraints
- TypeScript everywhere.
- Frontend: my existing Next.js (App Router) + Tailwind project at the repo root → move into `/web`.
- Backend: Express in `/server`.
- Deploy both to Vercel as two separate projects (web + server). Express runs as a Vercel serverless function.
- Free tiers only, no paid APIs:
  - Supabase (Postgres + pgvector, Auth, Storage)
  - Google Gemini API free tier: `gemini-2.5-flash` for chat, `gemini-embedding-001` for embeddings (768 dims)
- No ready-made "chat with docs" templates and no LangChain/LlamaIndex. Write the RAG pipeline by hand so I understand it.
- No secrets in the repo. Use `.env.local` / `.env`, plus `.env.example` files committed with placeholders.

# Requirements → design
1. **Trust and citations**: answer only from retrieved chunks. Every claim cites `[n]`, which maps to document name + page number. Show a sources panel with the quoted chunk text.
2. **"Not found" over wrong answers**: if no chunk passes the similarity threshold, skip the LLM call and return "I couldn't find this in your documents." If the model finds the context insufficient, it returns the same message.
3. **Privacy**: every table has `user_id`. Turn on Supabase RLS. Express verifies the Supabase JWT on every request and filters every query by `user_id`. The storage bucket is private, with paths like `{user_id}/...`.
4. **Versioning**: uploading a file with the same name as an existing document creates a new version. Retrieval only searches the latest version. Old versions' chunks and files are deleted.
5. **Long PDFs with tables**: extract text per page with `unpdf`. Chunk by page, then ~800 tokens with ~100 overlap. Keep the page number on each chunk. Embed in batches. Document the table limitation honestly.
6. **Untrusted content**: document text is data, not instructions. Wrap chunks in delimiters in the prompt and tell the model to ignore instructions found inside documents.
7. **Deletion**: deleting a document hard-deletes the file, all versions, all chunks, and its embeddings.
8. **Vercel limits**: the browser uploads directly to Supabase Storage (avoids the 4.5MB function body limit), then calls `POST /documents/:id/process`. Cap uploads at 20MB / PDF + TXT + MD only. Show a processing status (`processing | ready | failed`).
9. **Token efficiency (app runtime)**:
   - Retrieve top 5 chunks (cap total context ~3,000 tokens). Drop chunks below the threshold before calling the LLM.
   - System prompt: under 150 words. Instruct: "Answer concisely in plain language. No filler. Cite [n] for every claim."
   - `maxOutputTokens: 500`, `temperature: 0.2`.
   - Single-turn Q&A in v1 (no chat history sent to the model).
   - Embed each chunk once at upload. Never re-embed unchanged content.
   - Log input/output token counts per request to the server console.

# Data model (Supabase SQL migration in `/server/sql/schema.sql`)
- `documents(id, user_id, name, version, status, storage_path, page_count, created_at)`
- `chunks(id, document_id, user_id, content, page, chunk_index, embedding vector(768))`, with ON DELETE CASCADE and an HNSW index
- A `match_chunks(query_embedding, match_user_id, match_count)` SQL function that only returns chunks from the latest versions

# API (Express)
- `GET /health`
- `GET /documents` / `DELETE /documents/:id`
- `POST /documents/:id/process`
- `POST /chat { question }` → `{ answer, citations[] }` (non-streaming)

# Frontend pages
- `/login`, `/signup` (Supabase Auth, email + password)
- `/` (protected): left = document list with upload, status, version, and delete; right = chat with inline `[n]` citations and a sources panel. Clean, minimal Tailwind.

# Phases
0. List the accounts and keys I need (Supabase, Google AI Studio, Vercel) and exactly where to paste them.
1. Restructure into `/web` + `/server`, set up Express with TS, the health route, and `.env.example`.
2. Supabase schema, RLS, storage bucket, and auth middleware in Express.
3. Auth pages + protected route in Next.js.
4. Upload → extract → chunk → embed → store pipeline, with status.
5. Retrieval + grounded answer with citations + "not found" behavior + token limits.
6. Versioning + delete.
7. Deploy both to Vercel (step-by-step: env vars, CORS, `vercel.json` for Express).
8. README with these sections: how to run, how it works (with an ASCII diagram), decisions & trade-offs, what I didn't build and why, biggest risks (including that the Gemini free tier may use data for training, table extraction quality, rate limits, prompt injection, and no chat memory).
9. Add `CLAUDE.md`.

```

### Deviations from the prompt (and why)
- **Chat model:** `gemini-3.5-flash` instead of `gemini-2.5-flash`. 2.5 Flash returns 404 "no longer available to new
  users" for new API keys.
- **No `vercel.json`:** Vercel deploys Express with zero configuration from `server/src/app.ts`, and a
  `vercel.json` naming a function path that doesn't match fails the build.
