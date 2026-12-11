import { createClient } from "@supabase/supabase-js";
import { env } from "./env.js";

// Server-only admin client. It uses the service-role key, which BYPASSES RLS,
// so every query made with it must filter by the signed-in user's id.
export const supabaseAdmin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export const STORAGE_BUCKET = "documents";
