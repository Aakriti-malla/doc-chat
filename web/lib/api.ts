import { supabase } from "./supabase";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

// An API failure with a message that is safe to show to the user.
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

// Fallback messages when the server didn't send a usable { error } (e.g. a Vercel 504 HTML page).
function fallbackMessage(status: number) {
  if (status === 404) return "We couldn't find that. It may have been deleted.";
  if (status >= 500) return "Something went wrong on our side. Please try again.";
  return "That request couldn't be completed. Please try again.";
}

// Calls the Express API with the signed-in user's access token and handles failures:
// - 401: the session is invalid or expired -> sign out locally, which sends the user to /login.
// - 404 / 5xx / network failure: throws an ApiError with a friendly message for inline display.
// Returns the successful Response for the caller to read.
async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err; // cancelled on purpose
    throw new ApiError("We couldn't reach the server. Check your connection and try again.", 0);
  }

  if (res.status === 401) {
    // Signing out fires RequireAuth's auth listener, which redirects to /login with the Next.js router.
    await supabase.auth.signOut({ scope: "local" });
    throw new ApiError("Your session has expired. Please log in again.", 401);
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // 404s always get our own wording; other errors use the server's message (always user-safe) if present.
    const serverMessage = typeof body.error === "string" ? body.error : null;
    const message = res.status === 404 ? fallbackMessage(404) : (serverMessage ?? fallbackMessage(res.status));
    throw new ApiError(message, res.status);
  }

  return res;
}

// JSON request -> parsed JSON response.
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authorizedFetch(path, init);
  return (await res.json().catch(() => ({}))) as T;
}

type StreamHandlers = {
  onToken: (text: string) => void;
  onCitations: (citations: unknown) => void;
  onDone: (answer: string) => void;
};

// POSTs JSON and reads a Server-Sent Events response with fetch + ReadableStream.
// Events: plain "data" = a token, "citations", "done", "error" (see server/src/routes/chat.ts).
export async function apiStream(path: string, body: unknown, handlers: StreamHandlers, signal?: AbortSignal) {
  const res = await authorizedFetch(path, { method: "POST", body: JSON.stringify(body), signal });
  if (!res.body) throw new ApiError(fallbackMessage(500), 500);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;

  // Handles one complete event block ("event: x\ndata: {...}").
  const handleEvent = (block: string) => {
    let event = "message";
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!data) return;
    const payload = JSON.parse(data);

    if (event === "message") handlers.onToken(payload.text ?? "");
    else if (event === "citations") handlers.onCitations(payload);
    else if (event === "done") {
      finished = true;
      handlers.onDone(payload.answer ?? "");
    } else if (event === "error") {
      throw new ApiError(payload.error ?? fallbackMessage(502), 502);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // Events are separated by a blank line; keep any incomplete event in the buffer.
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    blocks.forEach(handleEvent);
  }
  if (buffer.trim()) handleEvent(buffer);

  if (!finished) {
    throw new ApiError("The answer was interrupted. Please try again.", 0);
  }
}
