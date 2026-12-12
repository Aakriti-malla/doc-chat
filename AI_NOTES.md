# AI mistakes log

Places where the AI assistant's earlier output was wrong, and how we caught it.

## 1. Wrong Supabase URL copied into `web/.env.local`, hidden by a too-forgiving auth test

- **What happened:** `server/.env` had `SUPABASE_URL=https://<ref>.supabase.co/rest/v1/`, which is the
  REST endpoint rather than the project URL. When creating `web/.env.local`, the assistant copied that value
  across without checking its format.
- **Why it wasn't caught earlier:** the Phase 2 test only checked that a fake token got a `401`. The auth
  middleware turns *any* Supabase error into `401`, so the Supabase `404` behind it looked like a pass.
- **How we caught it:** signup in the browser failed with `Invalid path specified in request URL` (404).
  supabase-js appends `/auth/v1/signup` to the URL, giving `.../rest/v1/auth/v1/signup`.
- **Fix:** strip `/rest/v1/` from both env files. Lesson: a negative test ("bad token is rejected") needs a
  positive counterpart ("Supabase actually answered"). We now check that the server can reach Supabase
  directly before trusting a 401.

## 2. `schema.sql` assumed Supabase grants table privileges automatically

- **What happened:** the migration created tables and RLS policies but no `GRANT` statements. Newer Supabase
  projects no longer auto-grant table privileges to `service_role` / `authenticated`, so even the server's
  secret key got `permission denied for table documents`.
- **How we caught it:** a direct query with the service-role key while diagnosing issue 1.
- **Fix:** added explicit `grant` statements (section 3b of `server/sql/schema.sql`).

## 3. Gemini calls had no timeout and only retried 429/503

- **What happened:** the Phase 4 `withRetry` helper only retried HTTP 429 and 503, and the Gemini client had
  no request timeout.
- **How we caught it:** while testing Phase 5 answers, Gemini returned a 503, and the retried request then
  hung for over two minutes before failing with `fetch failed` / `ECONNRESET`. On Vercel, that would have
  held the function open until it timed out.
- **Fix:** 30s timeout per Gemini request; retry 429/500/503/504 and network errors with backoff; `/chat`
  now returns a clear 502 "try again" message instead of a generic 500.

## 4. Server code only ran under `tsx`, not plain Node

- **What happened:** in Phase 1 the assistant set the server up with extensionless ESM imports
  (`import x from "./routes/chat"`) and said "Vercel bundles the code itself". That was an unchecked assumption.
  `tsx` tolerates missing extensions; Node's ESM loader does not.
- **How we caught it:** before deploying (Phase 7), we compiled the server with `tsc` and loaded it with plain
  Node: `ERR_MODULE_NOT_FOUND ... dist/middleware/requireAuth`.
- **Fix:** added `.js` to every relative import and switched `tsconfig` to `NodeNext`, so a missing extension is
  now a type error. Also renamed the local starter `src/index.ts` -> `src/local.ts` so Vercel's Express
  detection can only pick `src/app.ts`.

## 5. Wrong diagnosis of a Vercel build error (TS2688), then the real fix

- **What happened:** the first Vercel deploy of `/server` failed with
  `TS2688: Cannot find type definition file for 'node'`. The assistant reproduced the same message locally with
  `pnpm install --prod` and concluded that Vercel skips devDependencies, so it moved the `@types/*` packages to
  `dependencies`. The next deploy failed with the identical error.
- **Why the first diagnosis was wrong:** a matching error message is not the same cause. The build log showed
  Vercel was compiling with our own TypeScript 7, which is itself a devDependency, so devDependencies *were*
  installed.
- **Real cause:** Vercel type-checks through a temporary tsconfig in the OS temp folder, and TypeScript then looks
  for `@types/node` relative to that folder (known issue: vercel/vercel#17846).
- **How we confirmed it:** we recreated Vercel's setup locally (a temp tsconfig that `extends` ours) and saw it
  fail; pinning TypeScript 5 failed too; adding `"typeRoots": ["./node_modules/@types"]` passed on TS 7 and 5.
- **Fix:** pinned `typeRoots` in `server/tsconfig.json` and moved the `@types/*` packages back to
  `devDependencies`. Lesson: reproduce the failure *the way the real system runs it* before calling a fix done.

## 6. Processing errors sent raw internal messages to the browser

- **What happened:** the Phase 4 `POST /documents/:id/process` handler responded with
  `Processing failed: ${err.message}`, so any internal error text (database or Gemini messages) reached the
  user's screen. Also, `requireAuth` was mounted globally, so unknown URLs returned 401 instead of 404.
- **How we caught it:** while adding the central error middleware (follow-up Phase 1), the assistant listed
  every `res.status(...)` and `throw` in the server and reviewed what each one sends to the client.
- **Fix:** an `HttpError` class marks messages that are safe to show (e.g. "No text found… scanned PDF").
  Everything else gets a generic message, with details logged on the server only. Auth is now attached per
  router, and unknown paths get a JSON 404.

## 7. Retries wasted time on a daily quota and on cancelled requests

- **What happened:** `withRetry` treated every 429 as a short rate limit and every non-API error as a network
  blip. A free-tier **daily** quota error (`GenerateRequestsPerDay…`, retry in ~11 hours) was retried three
  times, adding 14s before failing. A request cancelled on purpose ("This operation was aborted") was also retried.
- **How we caught it:** the follow-up Phase 2 end-to-end test used up the chat model's free quota (20
  requests/day for this project) and the server log showed the useless retries.
- **Fix:** `isQuotaExhausted()` spots daily or long quota errors (fail at once, with a clear "free daily limit
  reached" message in chat and uploads). `withRetry` also stops when the caller's abort signal has fired.

## 8. "Make shorter" (concise) instruction was ignored by the model

- **What happened:** the concise rule ("at most 3 sentences") was appended to the system prompt. When the
  question itself asked for detail ("…one fact per sentence"), the model followed the question and returned
  5 sentences.
- **How we caught it:** the end-to-end test counted sentences for `concise: false` vs `concise: true`; both were 5.
- **Fix:** the length limit now goes in the user message right after the question and says it overrides the
  question's wording. Re-tested on two questions: 2 sentences each, citations kept.

## 9. The Upload button couldn't be reached with the keyboard

- **What happened:** in Phase 4 the file input inside the "Upload" label used Tailwind's `hidden` class
  (`display: none`). Elements with `display: none` can't receive focus, so keyboard and screen-reader users had
  no way to upload a document.
- **How we caught it:** during the accessibility pass for the AI-native UI (follow-up Phase 3), while adding
  visible focus rings to every control.
- **Fix:** the input is now `sr-only` (visually hidden but focusable), and the label shows the indigo focus ring
  when the input has keyboard focus (`has-[:focus-visible]`).
