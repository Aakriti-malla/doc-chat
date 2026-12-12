# Chat With Your Documents

Upload documents and ask questions; answers are grounded in your files and cite their sources as `[n]`.

- **Live:** https://chatwithdocweb.vercel.app
- **Demo video:** [Video](https://github.com/user-attachments/assets/3fb33348-059a-49e9-b7f8-253623c69b1a)

## Run locally

**Prerequisites:** Node.js 20+, pnpm (`corepack enable`), a free Supabase project, a Google AI Studio API key.

| Variable | File | Purpose | Where to get it |
|---|---|---|---|
| `SUPABASE_URL` | `server/.env` | Supabase project URL (no `/rest/v1/`) | Supabase → Project Settings → API Keys |
| `SUPABASE_SERVICE_ROLE_KEY` | `server/.env` | Server-only DB/Storage access | Same page: service_role / secret key |
| `GEMINI_API_KEY` | `server/.env` | Embeddings + chat | https://aistudio.google.com/apikey |
| `CORS_ORIGIN` | `server/.env` | Allowed frontend origin(s), comma-separated | `http://localhost:3000` locally |
| `PORT` | `server/.env` | API port (default 4000) | Any free port |
| `NEXT_PUBLIC_SUPABASE_URL` | `web/.env.local` | Supabase project URL for auth/uploads | Same as `SUPABASE_URL` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `web/.env.local` | Public key for the browser | Supabase → API Keys: anon / publishable |
| `NEXT_PUBLIC_API_URL` | `web/.env.local` | Express API URL, no trailing slash | `http://localhost:4000` locally |

Optional: `SIMILARITY_THRESHOLD` (default `0.6`), `GEMINI_CHAT_MODEL` (default `gemini-3.1-flash-lite`).

1. In Supabase → **SQL Editor**, run [`server/sql/schema.sql`](server/sql/schema.sql) (tables, RLS, `match_chunks`, bucket; re-runnable).
2. Optional for local testing: Authentication → Email → turn off **Confirm email**.
3. Copy the env files and fill them in:

```bash
cp server/.env.example server/.env
cp web/.env.example web/.env.local
```

4. Start the API and the web app in two terminals:

```bash
cd server && pnpm install && pnpm dev    # http://localhost:4000
```

```bash
cd web && pnpm install && pnpm dev       # http://localhost:3000
```

## How it works

```
browser ──upload (≤20 MB)──▶ Supabase Storage  {user_id}/{doc_id}/{file}
   │ POST /documents/:id/process
   ▼
extract   unpdf (PDF) · mammoth (DOCX) · html-to-text (HTML) · papaparse (CSV) · JSON.parse
   ▼
chunk     ~800 tokens, each chunk keeps a location (page / paragraphs / rows / JSON path)
   ▼
embed     gemini-embedding-001, 768 dims, batches of 20
   ▼
pgvector  chunks table, HNSW cosine index
   ▲
   │ POST /chat: embed question → match_chunks (top 5, this user, latest version)
retrieve  drop similarity < 0.6 ── none left? ──▶ "I couldn't find this in your documents." (no LLM call)
   ▼
answer    gemini-3.1-flash-lite, streamed via SSE ──▶ text with [n] + source chips
```

- **Chunking per format:** PDF per page, then ~800 tokens / ~100 overlap; CSV ≤50 rows with the header repeated;
  JSON as `path: value` lines; DOCX/HTML by paragraph; TXT/MD as one page.
- **Retrieval threshold:** chunks below 0.6 cosine similarity are dropped. If the model judges the rest
  insufficient, it must return the same "not found" sentence.
- **Citations:** excerpts are numbered `[1]…[5]` in `<excerpt>` tags. The server returns only cited sources; the UI
  shows one chip per file (name + ~120-char snippet, location in the tooltip).
- **Versioning:** uploading the same file name creates version n+1. Once it is ready, older versions' rows, chunks
  and files are deleted.
- **Deletion:** hard-deletes every version: Storage files first, then rows; chunks go via `ON DELETE CASCADE`.
- **Auth/RLS:** Express verifies the Supabase JWT on every route except `/health` and filters every query by
  `user_id`. RLS allows read-own-rows only, and the bucket is private per user folder.

## Decisions & trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| Gemini free tier, `gemini-3.1-flash-lite` | `gemini-2.5-flash` returns 404 for new keys; 3.5 Flash allowed 20 requests/day | Smaller model; free-tier data use and rate limits (see risks) |
| Supabase for DB, vectors, auth and storage | One free service; pgvector + RLS + private bucket | Free projects pause when inactive |
| Hand-written RAG, no LangChain | Every step is visible in `server/src/rag/` | More code to maintain by hand |
| "Not found" over guessing | Threshold 0.6 (measured: related 0.70–0.78, unrelated 0.52–0.61) + model fallback | Tuned on a small sample; may miss loosely worded questions |
| Single-turn chat | Small prompts, every answer traceable to sources | Follow-ups ("and in 2023?") lose context |
| SSE streaming over `fetch` | First token in ~1s; `EventSource` can't send POST or auth headers | Hand-written SSE parsing on the client |
| Snippet sources, one chip per file | Full ~800-token chunks buried the answer | Full passage is not visible in the UI |
| Browser uploads straight to Storage | Vercel rejects request bodies over 4.5 MB | Two steps: a file can be uploaded but never processed |

## Not built (and why)

- **OCR for scanned PDFs:** for phase 2.
- **Model change option:** for phase 2.
- **Forget password:** for phase 2.  
- **Table-aware parsing:** `unpdf` and `mammoth` return plain text; table structure needs a dedicated parser.
- **Chat memory:** kept single-turn so prompts stay small and answers stay traceable.
- **Sharing / teams:** every document is private to one user by design (RLS + `user_id` filters).

## Biggest risks

- **Free-tier data use** → Google may use prompts and excerpts to improve its products → don't upload confidential
  files; a paid tier or another provider is needed for private data.
- **Table extraction** → PDF/Word tables become flat text, so table questions can be wrong or "not found" → needs
  table-aware parsing.
- **Prompt injection** → a document could try to steer the answer → excerpts are delimited, fake delimiters are
  escaped, and the prompt says to ignore instructions in documents; this reduces the risk but doesn't remove it.
- **Rate limits** → free-tier 429/503 errors interrupt chat or uploads → retries with backoff, and a clear message
  when the daily quota is used up.
- **Large CSV / nested JSON** → thousands of chunks can pass the 300s Vercel limit; only 5 chunks are retrieved per
  answer → keep files small; whole-table questions need SQL-style aggregation.
- **Hallucinated citations** → the model could cite an excerpt that doesn't support the claim → only cited, existing
  excerpts are returned and their snippets are shown so users can check; there is no automatic claim verification.

## AI setup

Built with Claude Code. The rules and the original prompt are in [`CLAUDE.md`](CLAUDE.md), and mistakes are logged
in [`AI_NOTES.md`](AI_NOTES.md). One example:

- **Wrong:** the "Make shorter" rule (at most 3 sentences) was in the system prompt, and the model ignored it when
  the question asked for detail.
- **Caught:** an end-to-end test counted sentences with `concise` off and on; both answers had 5.
- **Fix:** the rule now goes in the user message right after the question; re-tested at 2 sentences, citations kept.
