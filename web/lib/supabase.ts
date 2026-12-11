import { createClient } from "@supabase/supabase-js";

// Browser Supabase client. Uses the public anon key; RLS limits what it can see.
// The session (access token) is kept in localStorage and refreshed automatically.
export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);
