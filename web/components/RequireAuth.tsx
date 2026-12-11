"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { PageLoader } from "@/components/PageLoader";
import { supabase } from "@/lib/supabase";

// Client-side guard: shows children only when signed in, otherwise redirects to /login.
// Real protection is on the server: the Express API rejects requests without a valid token.
export function RequireAuth({ children }: { children: (session: Session) => ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecking(false);
      if (!data.session) router.replace("/login");
    });

    // React to sign-out (or the session expiring) in this or another tab.
    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      if (!newSession) router.replace("/login");
    });

    return () => listener.subscription.unsubscribe();
  }, [router]);

  if (checking || !session) {
    return <PageLoader />;
  }

  return <>{children(session)}</>;
}
