import Link from "next/link";

// Shown for any URL that doesn't match a page.
export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-sm font-semibold text-zinc-500">404</p>
      <h1 className="text-2xl font-semibold text-zinc-900">Page not found</h1>
      <p className="text-zinc-600">The page you&rsquo;re looking for doesn&rsquo;t exist or has moved.</p>
      <Link
        href="/"
        className="mt-2 rounded-md bg-zinc-900 px-4 py-2 text-sm text-white hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
      >
        Go to home
      </Link>
    </main>
  );
}
