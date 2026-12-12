# Chat With Your Documents

Upload PDF, Word (DOCX), HTML, text, Markdown, CSV, or JSON files and ask questions about them. Every answer
streams in, is grounded in your documents, and cites its sources (`[1]`, `[2]` …). Each source links to a document
name, a short snippet of the passage used, and its location (page, paragraphs, row range, or JSON path). If the answer isn't in your documents, the app says so
instead of guessing.

**Live demo:** https://chatwithdocweb.vercel.app

| Part | Stack |
|---|---|
| Frontend (`/web`) | Next.js (App Router) + Tailwind, deployed on Vercel |
| Backend (`/server`) | Express 5 + TypeScript, deployed on Vercel as a serverless function |
| Data | Supabase: Postgres + pgvector, Auth (email + password), private Storage |
| AI | Google Gemini free tier: `gemini-embedding-001` (768-dim) and `gemini-3.1-flash-lite` |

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
# GEMINI_CHAT_MODEL=gemini-3.5-flash                    # optional, overrides the default gemini-3.1-flash-lite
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
   │ 1. check type (TXT/MD/CSV/JSON/HTML/PDF/DOCX), ≤20 MB      │ POST /chat { question, concise? }
   │ 2. upload file straight to Supabase Storage                ▼
   │    path: {user_id}/{doc_id}/{file}                      Express ── verify Supabase JWT ──▶ user_id
   │    (skips Vercel's 4.5 MB request limit)                   │
   │ 3. POST /documents/:id/process                             │ embed question (RETRIEVAL_QUERY)
   ▼                                                            ▼
 Express ── verify Supabase JWT ──▶ user_id                  match_chunks(): top 5 by cosine similarity,
   │ create row: status = processing, version = n+1           this user only, latest ready version only
   │ download file from Storage                                 │
   │ parse by type: PDF per page (unpdf), CSV (papaparse),      │ drop chunks below 0.6 similarity
   │   JSON (path: value lines), DOCX (mammoth),                │ cap context at ~3,000 tokens
   │   HTML (html-to-text); chunk to ~800 tokens                │
   │ embed in batches (RETRIEVAL_DOCUMENT, 768 dims)            │
   │ insert chunks + embeddings (pgvector, HNSW index)          ├── nothing left? ──▶ "I couldn't find this in
   │ status = ready (or failed)                                 │                      your documents." (no LLM call)
   │ delete older versions (rows, chunks, files)                ▼
   ▼                                                         Gemini Flash: excerpts wrapped in <excerpt> tags,
 Postgres: documents ─< chunks (ON DELETE CASCADE)            "cite [n] for every claim", temp 0.2, 500 tokens max
                                                                │
                                                                ▼
                                                             SSE stream: tokens ─▶ citations ─▶ done
                                                             ──▶ answer with [n] badges + source chips
                                                                 (one per file: name + ~120-char snippet)
```

### Trust and citations
- The model sees only the retrieved excerpts, numbered `[1]…[n]`, and is told to cite every claim and use no
  outside knowledge.
- The server returns only the sources the answer actually cites, keeping their numbers. Each citation carries
  the document name, location, similarity score, and the exact chunk text. The UI shows them as compact source
  chips (see UI choices).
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

### CSV, JSON, DOCX and HTML chunking
- **CSV** (`papaparse`): up to ~50 rows per chunk, and **the header row is repeated in every chunk**, so each chunk
  makes sense on its own (the model sees column names next to the values). A chunk holds fewer rows when rows are
  long, to stay near ~800 tokens, because Gemini's embedding input is capped at about 2,048 tokens. Location =
  data row range, e.g. `rows 51–100`.
- **JSON**: invalid JSON is rejected with a clear message. Valid JSON is flattened to readable `path: value` lines
  (`users[0].name: Ana`), grouped by top-level path, and packed into ~800-token chunks. Location = top-level path,
  e.g. `$.users`, or a range like `$[0] – $[67]` for a top-level array. Nesting deeper than 100 levels is rejected.
- **DOCX** (`mammoth`) and **HTML** (`html-to-text`, with scripts, styles, images and link URLs dropped) have no
  pages, so their text is split into paragraphs, and whole paragraphs are packed into ~800-token chunks. Location =
  paragraph range in reading order, e.g. `paragraphs 4–12`. Word tables come out as plain text, like PDF tables.
- **File checks on both sides:** the browser checks extension and size before uploading. The server rejects other
  extensions (415) and checks the content: a `.pdf` must start with the PDF signature, a `.docx` with the ZIP
  signature, text formats (including HTML) must be valid UTF-8, and files must be ≤ 20 MB.
- `chunks.location` (text) replaced the old `chunks.page` column; existing PDF chunks were migrated to `page N`.
  Versioning and delete work by file name, so they behave the same for every type.

### Streaming
- `POST /chat` answers with **Server-Sent Events**: each token as it arrives, then `event: citations`, then
  `event: done` with the final, cleaned-up answer. The browser reads it with `fetch` + `ReadableStream`, because
  `EventSource` can't send a POST body or an `Authorization` header.
- Retrieval runs before the stream starts, so its errors are still normal JSON responses. The "not found" shortcut
  streams the same events without calling the model.
- If the browser disconnects, the server aborts the Gemini request, so no tokens are spent on an answer nobody
  reads.
- `concise: true` ("Make shorter") adds a 3-sentence limit to the end of the user message. It isn't in the system
  prompt, because there a question asking for detail overrode it in testing.

### UI choices
- **One conversation column** (`max-w-3xl`) with the composer docked at the bottom. Documents live in a collapsible
  left drawer: open by default on wide screens, an overlay with a backdrop on phones.
- **Knowledge-base drawer:** two stat cards (documents, indexed chunks), an "Add knowledge" card (drag-and-drop or
  browse, then "Upload and index"), and a list that scrolls on its own. Each row shows the file's real size and
  chunk count (stored on the `documents` row at processing time). A badge appears only while processing or failed.
- **Answers** are white cards next to a gradient assistant avatar; questions are gray bubbles on the right. A
  three-dot typing indicator shows only until the first token arrives. Under each finished answer: **Copy** (with a
  toast), **Regenerate**, and **Make shorter**.
- **Citations** are small numbered badges in the text. Under the answer, each cited **file** gets one compact
  **source chip**: file name, its `[n]` numbers, and the first ~120 characters of its best-matching chunk. Clicking a
  badge highlights its chip; the location (page, rows, path) is in the chip's tooltip.
- **Why snippets, not full chunks:** a chunk is up to ~800 tokens, so showing five of them buried the answer. A short
  snippet is enough to recognise the source, and one chip per file avoids repeating the same document.
- **Colour has jobs:** the indigo→violet gradient appears only on the assistant avatar and the send button, solid
  indigo on primary actions and file icons, blue only on citation badges, red only on failures. All text uses
  colours that meet WCAG AA contrast on its background (`#111827`, `#374151`, gray `#6B7280` on white only, indigo
  `#4F46E5`, red `#B91C1C`); the lighter palette colours are used only for backgrounds, borders, and icons.
- **Accessibility:** the thread is a `role="log"` live region (`aria-busy` while streaming, so screen readers read
  the finished answer instead of every token). Icon-only buttons have `aria-label`s, every focusable element gets a
  visible indigo focus ring, and with `prefers-reduced-motion` there is no pulse, spin, or fade.
- **No invented content:** no suggested prompts, sample questions, or placeholder data. Only the user's own
  documents and answers appear.

### API
| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness check (no auth) |
| GET | `/documents` | List the user's documents with status, version, page count |
| POST | `/documents/:id/process` | `{ name, storagePath }`: process a file already uploaded to Storage |
| DELETE | `/documents/:id` | Hard-delete the document and all its versions |
| POST | `/chat` | `{ question, concise? }` → Server-Sent Events: token `data` events, then `event: citations`, then `event: done` (`event: error` if it fails mid-stream) |

---

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| **`gemini-3.1-flash-lite` instead of the specified `gemini-2.5-flash`** | Google returns 404 "no longer available to new users" for 2.5 Flash and 2.5 Flash-Lite on new API keys. Its successor, 3.5 Flash, allowed only 20 free requests per day on this project. Flash-Lite passed the same grounding, citation, not-found, injection, and concise tests. | A smaller model; answers can be less nuanced. `GEMINI_CHAT_MODEL` switches models without a code change. |
| **Browser uploads straight to Storage** | Vercel functions reject request bodies over 4.5 MB. | Two steps (upload, then process), so a file can be uploaded but never processed (see risks). |
| **Processing runs inside the `POST /process` request** | No queue or worker to run or pay for; simplest thing that works on Vercel. | Bounded by the function time limit (300s on Hobby). Very large PDFs could time out. |
| **Chunk by page, then ~800 tokens / ~100 overlap** | Every chunk has exactly one page number, so citations are precise. | Sentences that span a page break are split, and tiny pages make tiny chunks. |
| **Tokens estimated as characters ÷ 4** | No tokenizer dependency; close enough for sizing chunks. | Sizes are approximate, especially for non-English text. |
| **Similarity threshold 0.6** | Measured with `gemini-embedding-001`: related questions scored ~0.70–0.78, unrelated ~0.52–0.61. | Tuned on a small sample. Too high misses real answers, too low lets in noise. The model's own "not found" is the second line of defence. Configurable via `SIMILARITY_THRESHOLD`. |
| **Server uses the service-role key + explicit `user_id` filters, with RLS as a backstop** | Simple server code; RLS still protects the data if the anon key is misused. | Privacy depends on every server query filtering by `user_id`, which has to be done by hand. |
| **Auth check calls `supabase.auth.getUser(token)`** | Always correct, catches revoked sessions, no JWT secret to manage. | One extra network round-trip per request. |
| **Client-side route guard on `/`** | Keeps auth in one place (supabase-js); real protection is server-side. | A signed-out user briefly sees a spinner before the redirect. |
| **`hnsw.iterative_scan` in `match_chunks`** | The HNSW index finds nearest neighbours *before* the `user_id` filter, so without it a user could get fewer than 5 results. | Requires pgvector ≥ 0.8 (Supabase has it). |
| **Retrieval uses the latest *ready* version** | A document stays searchable while its new version processes. | Briefly, an answer can come from the old version. |
| **Retries with backoff (429/5xx/network) and a 30s timeout on Gemini calls** | The free tier often returns 503 "high demand". | In the worst case (4 attempts × 30s timeout + backoff) a request can take ~2 minutes before failing with a clear message. |

---

## What I didn't build, and why

Scope was set by a less-than-24-hour deadline: a small, working, honest v1 first.

- **Chat memory / follow-up questions.** Each question is answered on its own, which keeps prompts small and
  answers traceable to sources. Adding it means sending condensed history or rewriting follow-ups into standalone
  questions.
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
2. **Table extraction quality.** PDF and Word tables come out as flattened text: cells separated by spaces or newlines,
   with no row/column structure. Questions about tabular data (e.g. "Q3 revenue for region X") can be answered
   wrongly or reported as not found. Scanned (image-only) PDFs have no text at all; they fail with a clear
   message.
3. **Rate limits and availability.** Free-tier Gemini has per-minute and per-day request and token limits, set per
   project and per model, and Google doesn't publish them in its docs (see https://aistudio.google.com/rate-limit
   while signed in). `gemini-3.5-flash` allowed only **20 requests per day** on this project, which a reviewer
   could use up in minutes. During development the models also often returned 503 "high demand". Short limits are
   retried; a used-up daily quota fails at once with "The AI service's free daily limit has been reached".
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
8. **Large CSVs.** A 20 MB CSV can become thousands of chunks. Every chunk is embedded at upload, so a large file can
   run past the 300s Vercel limit (leaving the document stuck in `processing`) or use up the embedding quota. Vector
   search is also weak at whole-table questions ("total revenue", "average price"): retrieval returns at most 5
   chunks of ~50 rows, so answers can only cover those rows, not the full table.
9. **Deeply nested JSON.** Each value becomes one `path: value` line, so deep nesting gives long, repetitive paths
   that use up tokens and dilute the embedding. A chunk is labelled with its top-level path only, so citations for
   deep data are coarse. Nesting past 100 levels is rejected, and very large top-level objects span several chunks
   with the same location.

---

## Repo layout

```
web/      Next.js app: /login, /signup, / (documents + chat)
server/   Express API: src/app.ts (routes), src/rag/ (extract, chunk, csv, json, ingest, retrieve, answer), sql/schema.sql
AI_NOTES.md   Log of mistakes the AI assistant made during the build and how each was caught
```
