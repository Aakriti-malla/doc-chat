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
