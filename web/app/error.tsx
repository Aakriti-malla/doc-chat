"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";

// Shown when a page crashes while rendering. Generic message only: no error details or stack traces.
export default function ErrorPage({ error, reset }: { error: unknown; reset: () => void }) {
  useEffect(() => {
    // Details stay in the browser console for debugging, not on screen.
    console.error(error);
  }, [error]);

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-2xl font-semibold text-zinc-900">Something went wrong</h1>
      <p className="text-zinc-600">An unexpected error occurred. Please try again.</p>
      <button
        onClick={() => reset()}
        className="mt-2 rounded-md bg-zinc-900 px-4 py-2 text-sm text-white hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
      >
        Try again
      </button>
    </main>
  );
}
