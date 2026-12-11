// A circular CSS spinner. It's decorative (aria-hidden); the caller provides the accessible text.
// `motion-safe:` means it only spins when the user hasn't asked for reduced motion.
export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin ${className}`}
    />
  );
}
