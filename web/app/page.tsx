"use client";

import type { Session } from "@supabase/supabase-js";
import { ChatPanel } from "@/components/ChatPanel";
import { DocumentPanel } from "@/components/DocumentPanel";
import { RequireAuth } from "@/components/RequireAuth";
import { supabase } from "@/lib/supabase";

export default function HomePage() {
  return <RequireAuth>{(session) => <Home session={session} />}</RequireAuth>;
}

function Home({ session }: { session: Session }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-zinc-200 px-6 py-3">
        <h1 className="font-semibold text-zinc-900">Chat with your documents</h1>
        <div className="flex items-center gap-4 text-sm text-zinc-600">
          <span>{session.user.email}</span>
          <button onClick={() => supabase.auth.signOut()} className="underline hover:text-zinc-900">
            Sign out
          </button>
        </div>
      </header>

      <main className="grid flex-1 grid-cols-1 md:grid-cols-[320px_1fr]">
        <DocumentPanel userId={session.user.id} />

        <ChatPanel />
      </main>
    </div>
  );
}
