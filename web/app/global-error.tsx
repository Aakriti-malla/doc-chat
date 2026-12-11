"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";
import "./globals.css";

// Last-resort error page, used when the root layout itself fails.
// It replaces the root layout, so it must render its own <html> and <body>.
export default function GlobalError({ error, reset }: { error: unknown; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
        <title>Something went wrong · Doc Chat</title>
        <h1 className="text-2xl font-semibold text-zinc-900">Something went wrong</h1>
        <p className="text-zinc-600">The app hit an unexpected error. Please try again in a moment.</p>
        <button
          onClick={() => reset()}
          className="mt-2 rounded-md bg-zinc-900 px-4 py-2 text-sm text-white hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
        >
          Try again
        </button>
      </body>
    </html>
  );
}
