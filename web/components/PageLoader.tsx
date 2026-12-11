// Full-area circular spinner. "Loading…" is visually hidden: screen readers announce it, nobody sees it.
// The spinner stays still under prefers-reduced-motion.
export function PageLoader() {
  return (
    <div role="status" className="flex flex-1 items-center justify-center">
      <span
        aria-hidden="true"
        className="h-8 w-8 rounded-full border-4 border-zinc-300 border-t-zinc-900 motion-safe:animate-spin"
      />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
