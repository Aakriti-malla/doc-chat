"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { ChatPanel } from "@/components/ChatPanel";
import { DocumentPanel } from "@/components/DocumentPanel";
import { MenuIcon } from "@/components/icons";
import { RequireAuth } from "@/components/RequireAuth";
import { supabase } from "@/lib/supabase";

export default function HomePage() {
  return <RequireAuth>{(session) => <Home session={session} />}</RequireAuth>;
}

const WIDE_SCREEN = "(min-width: 768px)";

function Home({ session }: { session: Session }) {
  // The documents drawer starts open on wide screens and closed on phones.
  // (This component only renders in the browser, after the session check, so window is available.)
  const [drawerOpen, setDrawerOpen] = useState(() => window.matchMedia(WIDE_SCREEN).matches);

  // Escape closes the drawer when it overlays the chat (phones).
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !window.matchMedia(WIDE_SCREEN).matches) setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  return (
    <div className="flex h-dvh flex-col bg-page">
      <header className="flex items-center gap-3 border-b border-zinc-200 bg-white px-4 py-2.5">
        <button
          onClick={() => setDrawerOpen((open) => !open)}
          aria-label={drawerOpen ? "Hide documents" : "Show documents"}
          aria-expanded={drawerOpen}
          aria-controls="documents-drawer"
          className="rounded-md p-1.5 text-ink-muted hover:bg-zinc-100 hover:text-ink"
        >
          <MenuIcon />
        </button>
        <h1 className="flex-1 truncate font-semibold text-ink">Chat with your documents</h1>
        <span className="hidden truncate text-sm text-ink-muted sm:inline">{session.user.email}</span>
        <button
          onClick={() => supabase.auth.signOut()}
          className="rounded-md px-2 py-1 text-sm font-medium text-brand hover:bg-brand/10"
        >
          Sign out
        </button>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* Phones: the open drawer overlays the chat, with a backdrop that closes it. */}
        {drawerOpen && (
          <button
            aria-label="Close documents"
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 z-20 bg-black/30 md:hidden"
          />
        )}
        {/* Hidden rather than removed when closed, so uploads in progress and polling keep running. */}
        <aside
          id="documents-drawer"
          aria-label="Documents"
          className={`absolute inset-y-0 left-0 z-30 w-80 max-w-[85vw] overflow-y-auto border-r border-zinc-200 bg-white shadow-lg md:static md:z-auto md:shadow-none ${
            drawerOpen ? "" : "hidden"
          }`}
        >
          <DocumentPanel userId={session.user.id} onClose={() => setDrawerOpen(false)} />
        </aside>

        <ChatPanel />
      </div>
    </div>
  );
}
