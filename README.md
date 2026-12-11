# Chat With Your Documents

Upload PDFs, text, or Markdown files and ask questions about them. Every answer is grounded in your documents and
cites its sources (`[1]`, `[2]` …), each linked to a document name, page number, and the exact passage used. If the
answer isn't in your documents, the app says so instead of guessing.

**Live demo:** https://chatwithdocweb.vercel.app

| Part | Stack |
|---|---|
| Frontend (`/web`) | Next.js (App Router) + Tailwind, deployed on Vercel |
| Backend (`/server`) | Express 5 + TypeScript, deployed on Vercel as a serverless function |
| Data | Supabase: Postgres + pgvector, Auth (email + password), private Storage |
| AI | Google Gemini free tier: `gemini-embedding-001` (768-dim) and `gemini-3.5-flash` |

The RAG pipeline is hand-written (no LangChain / LlamaIndex) so every step is visible in the code.

---

## How to run

### Prerequisites
- Node.js 20+ and pnpm (`corepack enable` picks the pinned pnpm version)
- A free [Supabase](https://supabase.com) project and a [Google AI Studio](https://aistudio.google.com/apikey) API key

### 1. Supabase
1. **SQL Editor → New query:** paste and run [`server/sql/schema.sql`](server/sql/schema.sql). It creates the
   tables, pgvector index, RLS policies, `match_chunks` function, and the private `documents` storage bucket.
   It is safe to re-run.
2. **Authentication → Sign In / Providers → Email:** turn **Confirm email** off for easy local testing. The
   built-in email sender is heavily rate-limited.
3. **Project Settings → API Keys:** copy the project URL, the **anon/publishable** key, and the
   **service_role/secret** key.

> The project URL is `https://<ref>.supabase.co`, with **no** `/rest/v1/` on the end.

### 2. Environment variables
Copy each `.env.example` and fill it in. Real env files are gitignored.

`server/.env`
```
PORT=4000
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service_role / secret key>    # server only, never in /web
GEMINI_API_KEY=<AI Studio key>
CORS_ORIGIN=http://localhost:3000                       # comma-separated list of allowed frontends
# SIMILARITY_THRESHOLD=0.6                              # optional
# GEMINI_CHAT_MODEL=gemini-3.1-flash-lite               # optional, if the default model is overloaded
```

`web/.env.local`
```
NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon / publishable key>
NEXT_PUBLIC_API_URL=http://localhost:4000
```

### 3. Start both apps
```bash
cd server && pnpm install && pnpm dev     # http://localhost:4000  (GET /health -> {"ok":true})
cd web    && pnpm install && pnpm dev     # http://localhost:3000
```
Sign up at `/signup`, upload a document, and ask a question.

### Deploying to Vercel
Create **two Vercel projects from the same repo**, one with Root Directory `server` and one with `web`, and add
the same env vars in each project's settings. Then:
- Set the server's `CORS_ORIGIN` to the web URL and the web's `NEXT_PUBLIC_API_URL` to the server URL.
  Redeploy after changing env vars.
- Set Supabase **Authentication → URL Configuration → Site URL** to the web URL.
- Add `ENABLE_EXPERIMENTAL_COREPACK=1` to both projects so Vercel uses the same pnpm version.

No `vercel.json` is needed. Vercel detects Express automatically from `server/src/app.ts`, which default-exports
the app. `server/src/local.ts` is only for local dev and is deliberately not named `index.ts`/`server.ts`, so
Vercel can't pick it up by mistake.

---

## How it works

```
 UPLOAD                                                       ASK
 ──────                                                       ───
 Browser                                                      Browser
   │ 1. check type (PDF/TXT/MD) and size (≤20 MB)               │ POST /chat { question }
   │ 2. upload file straight to Supabase Storage                ▼
   │    path: {user_id}/{doc_id}/{file}                      Express ── verify Supabase JWT ──▶ user_id
   │    (skips Vercel's 4.5 MB request limit)                   │
   │ 3. POST /documents/:id/process                             │ embed question (RETRIEVAL_QUERY)
   ▼                                                            ▼
 Express ── verify Supabase JWT ──▶ user_id                  match_chunks(): top 5 by cosine similarity,
   │ create row: status = processing, version = n+1           this user only, latest ready version only
   │ download file from Storage                                 │
   │ extract text per page (unpdf)                              │ drop chunks below 0.6 similarity
   │ chunk: ~800 tokens, ~100 overlap, never across pages       │ cap context at ~3,000 tokens
   │ embed in batches (RETRIEVAL_DOCUMENT, 768 dims)            │
   │ insert chunks + embeddings (pgvector, HNSW index)          ├── nothing left? ──▶ "I couldn't find this in
   │ status = ready (or failed)                                 │                      your documents." (no LLM call)
   │ delete older versions (rows, chunks, files)                ▼
   ▼                                                         Gemini Flash: excerpts wrapped in <excerpt> tags,
 Postgres: documents ─< chunks (ON DELETE CASCADE)            "cite [n] for every claim", temp 0.2, 500 tokens max
                                                                │
                                                                ▼
                                                             { answer, citations[] } ──▶ answer with [n] badges
                                                             + sources panel (doc name, page, quoted chunk)
```

### Trust and citations
- The model sees only the retrieved excerpts, numbered `[1]…[n]`, and is told to cite every claim and use no
  outside knowledge.
- The server returns only the sources the answer actually cites, keeping their numbers. Each citation carries
  the document name, page, similarity score, and the exact chunk text, which the UI shows in a sources panel.
- **"Not found" happens in two places:** if no chunk clears the similarity threshold, the LLM is never called.
  If the model judges the excerpts insufficient, it must reply with the exact not-found sentence, and the server
  then returns no citations.

### Privacy
- Every table has `user_id`. The Express server verifies the Supabase access token on every request (except
  `/health`) and filters every query by that user's id.
- RLS is on for every table. Signed-in users can only *read* their own rows, and anonymous users get nothing. All
  writes go through the server, which uses the service-role key and its own `user_id` filters.
- The Storage bucket is private. Users can only upload to and read from their own `{user_id}/` folder, and
  only the server deletes files.
- `match_chunks` takes the user id as an argument, so only the server role may execute it.

### Versioning and deletion
- Uploading a file with the same name as an existing document creates version `n+1`. The old version keeps
  answering questions while the new one processes. Once the new one is `ready`, older versions' rows, chunks,
  embeddings, and files are hard-deleted. If the new version fails, the old one is kept.
- Deleting a document hard-deletes **all** its versions: Storage files first, then rows. Chunks and embeddings
  go with the rows via `ON DELETE CASCADE`. Files go first so a failure can never leave a user's file behind with
  no row pointing to it.

### Token efficiency
- Each chunk is embedded once, at upload, and is never re-embedded.
- Top 5 chunks, total context capped at ~3,000 tokens, system prompt under 150 words.
- `maxOutputTokens: 500`, `temperature: 0.2`. Model "thinking" is turned off: on Flash models thinking tokens
  count toward `maxOutputTokens` and can leave an empty answer.
- Single-turn: no chat history is sent.
- Every chat request logs `tokens in / out / thinking` to the server console.

### API
| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness check (no auth) |
| GET | `/documents` | List the user's documents with status, version, page count |
| POST | `/documents/:id/process` | `{ name, storagePath }`: process a file already uploaded to Storage |
| DELETE | `/documents/:id` | Hard-delete the document and all its versions |
| POST | `/chat` | `{ question }` → `{ answer, citations[] }` (non-streaming) |

---

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| **`gemini-3.5-flash` instead of the specified `gemini-2.5-flash`** | Google returns 404 "no longer available to new users" for 2.5 Flash and 2.5 Flash-Lite on new API keys. 3.5 Flash is the direct successor. | Overloaded at times (503) during testing. `GEMINI_CHAT_MODEL` lets you switch to e.g. `gemini-3.1-flash-lite` without a code change. |
| **Browser uploads straight to Storage** | Vercel functions reject request bodies over 4.5 MB. | Two steps (upload, then process), so a file can be uploaded but never processed (see risks). |
| **Processing runs inside the `POST /process` request** | No queue or worker to run or pay for; simplest thing that works on Vercel. | Bounded by the function time limit (300s on Hobby). Very large PDFs could time out. |
| **Chunk by page, then ~800 tokens / ~100 overlap** | Every chunk has exactly one page number, so citations are precise. | Sentences that span a page break are split, and tiny pages make tiny chunks. |
| **Tokens estimated as characters ÷ 4** | No tokenizer dependency; close enough for sizing chunks. | Sizes are approximate, especially for non-English text. |
| **Similarity threshold 0.6** | Measured with `gemini-embedding-001`: related questions scored ~0.70–0.78, unrelated ~0.52–0.61. | Tuned on a small sample. Too high misses real answers, too low lets in noise. The model's own "not found" is the second line of defence. Configurable via `SIMILARITY_THRESHOLD`. |
| **Server uses the service-role key + explicit `user_id` filters, with RLS as a backstop** | Simple server code; RLS still protects the data if the anon key is misused. | Privacy depends on every server query filtering by `user_id`, which has to be done by hand. |
| **Auth check calls `supabase.auth.getUser(token)`** | Always correct, catches revoked sessions, no JWT secret to manage. | One extra network round-trip per request. |
| **Client-side route guard on `/`** | Keeps auth in one place (supabase-js); real protection is server-side. | A signed-out user briefly sees "Loading…" before the redirect. |
| **`hnsw.iterative_scan` in `match_chunks`** | The HNSW index finds nearest neighbours *before* the `user_id` filter, so without it a user could get fewer than 5 results. | Requires pgvector ≥ 0.8 (Supabase has it). |
| **Retrieval uses the latest *ready* version** | A document stays searchable while its new version processes. | Briefly, an answer can come from the old version. |
| **Retries with backoff (429/5xx/network) and a 30s timeout on Gemini calls** | The free tier often returns 503 "high demand". | In the worst case (4 attempts × 30s timeout + backoff) a request can take ~2 minutes before failing with a clear message. |

---

## What I didn't build, and why

Scope was set by a less-than-24-hour deadline: a small, working, honest v1 first.

- **Chat memory / follow-up questions.** Each question is answered on its own, which keeps prompts small and
  answers traceable to sources. Adding it means sending condensed history or rewriting follow-ups into standalone
  questions.
- **Streaming answers.** Answers are capped at 500 tokens, so the wait is short. Streaming plus citations
  complicates both the server and the UI.
- **Table-aware PDF extraction and OCR.** `unpdf` extracts plain text. Proper table parsing or OCR for scanned
  PDFs needs heavier tools or paid APIs (see risks).
- **Background job queue.** Processing happens inside the request; a queue (and retrying stuck jobs) is the next
  step for large files.
- **Hybrid search / re-ranking.** Pure vector search is enough for v1. Keyword search would help with exact
  terms like IDs and codes.
- **Browsing or restoring old versions.** The brief asks for old versions to be deleted, so there is nothing to
  restore.
- **Password reset, email confirmation flow, social login, per-user rate limits, automated tests.** Not required
  for v1. Behaviour was checked with scripted end-to-end runs against real Supabase and Gemini during
  development, but there is no committed test suite.
- **Cleanup of orphaned uploads** (file uploaded but `/process` never called, e.g. tab closed mid-upload).

---

## Biggest risks

1. **Gemini free tier and data use.** On Google's free tier, prompts and content may be used to improve Google's
   products and may be seen by human reviewers. Document excerpts and questions are sent to Gemini, so **don't
   upload confidential or personal documents** to this deployment. A paid tier (or another provider) is needed
   for real private data.
2. **Table extraction quality.** PDF tables come out as flattened text: cells separated by spaces or newlines,
   with no row/column structure. Questions about tabular data (e.g. "Q3 revenue for region X") can be answered
   wrongly or reported as not found. Scanned (image-only) PDFs have no text at all; they fail with a clear
   message.
3. **Rate limits and availability.** Free-tier Gemini has per-minute and per-day request and token limits, and
   during development the chat model often returned 503 "high demand". Large uploads embed many chunks and can
   hit the limits. Retries help, but a heavy upload or many users at once can still fail.
4. **Prompt injection.** Document text is untrusted: it is wrapped in `<excerpt>` delimiters (with fake delimiters
   inside the text neutralised), and the system prompt tells the model to ignore instructions found inside
   documents. In testing, an injected "ignore all previous instructions" chunk was treated as data. This lowers
   the risk but does not remove it. A determined attacker may still steer an answer, though only within the
   uploader's own account, since documents are never shared between users.
5. **No chat memory.** Follow-ups like "and what about 2023?" lose context and may return "not found". Users must
   ask complete questions.
6. **Long-running processing.** A very large PDF can exceed the 300s Vercel limit. The document then stays in
   `processing` with no automatic recovery; delete it and upload a smaller file.
7. **Free-tier infrastructure.** Supabase pauses free projects after a period of inactivity, so the first request
   after a pause fails until the project is resumed from the dashboard.

---

## Repo layout

```
web/      Next.js app: /login, /signup, / (documents + chat)
server/   Express API: src/app.ts (routes), src/rag/ (extract, chunk, ingest, retrieve, answer), sql/schema.sql
AI_NOTES.md   Log of mistakes the AI assistant made during the build and how each was caught
```
