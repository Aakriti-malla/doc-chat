"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronIcon, CopyIcon, RefreshIcon, SendIcon, ShortenIcon, SparkleIcon } from "@/components/icons";
import { apiStream } from "@/lib/api";

type Citation = {
  n: number;
  documentId: string;
  documentName: string;
  location: string; // "page 3", "rows 51–100", "$.users"
  content: string;
  similarity: number;
};

type Turn = {
  question: string;
  answer: string; // grows token by token while streaming
  citations?: Citation[];
  error?: string;
  streaming: boolean;
};

// The chat: a centered conversation column with the composer docked at the bottom.
// Each question is answered on its own (no chat history is sent to the model).
export function ChatPanel() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Keep the newest text in view as it streams in.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [turns]);

  // Hide the toast after 2 seconds.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Streams an answer into turn `index`. Used for new questions, Regenerate, and Make shorter.
  async function answer(index: number, q: string, concise: boolean) {
    setLoading(true);
    const update = (change: (turn: Turn) => Partial<Turn>) =>
      setTurns((all) => all.map((turn, i) => (i === index ? { ...turn, ...change(turn) } : turn)));

    try {
      await apiStream(
        "/chat",
        { question: q, concise },
        {
          onToken: (text) => update((turn) => ({ answer: turn.answer + text })),
          onCitations: (citations) => update(() => ({ citations: citations as Citation[] })),
          onDone: (final) => update(() => ({ answer: final })), // final, cleaned-up text
        },
      );
    } catch (err) {
      update(() => ({ error: (err as Error).message }));
    }

    update(() => ({ streaming: false }));
    setLoading(false);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || loading) return;
    setQuestion("");
    setTurns((all) => [...all, { question: q, answer: "", streaming: true }]);
    answer(turns.length, q, false);
  }

  // Regenerate / Make shorter: replace an existing answer in place.
  function redo(index: number, concise: boolean) {
    if (loading) return;
    setTurns((all) =>
      all.map((turn, i) =>
        i === index ? { question: turn.question, answer: "", streaming: true } : turn,
      ),
    );
    answer(index, turns[index].question, concise);
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setToast("Copied to clipboard");
    } catch {
      setToast("Couldn't copy. Please select the text and copy it manually.");
    }
  }

  return (
    <section aria-label="Chat" className="flex min-w-0 flex-1 flex-col">
      <div className="flex-1 overflow-y-auto">
        <div
          role="log"
          aria-live="polite"
          aria-busy={loading}
          aria-label="Conversation"
          className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6"
        >
          {turns.length === 0 && (
            <p className="text-center text-sm text-ink-muted">
              Ask a question about your documents. Answers cite their sources like [1].
            </p>
          )}

          {turns.map((turn, i) => (
            <div key={i} className="space-y-3">
              {/* User message: right-aligned gray bubble */}
              <div className="flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-zinc-200 px-4 py-2.5 text-sm text-ink">
                  <span className="sr-only">You asked: </span>
                  {turn.question}
                </p>
              </div>

              {/* Assistant reply: white rounded card */}
              <div className="flex items-start gap-3 motion-safe:animate-fade-in">
                <AssistantAvatar />
                <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-zinc-200 bg-white px-4 py-3 shadow-sm">
                  <span className="sr-only">Assistant: </span>

                  {turn.streaming && !turn.answer && !turn.error && <TypingIndicator />}

                  {turn.answer && (
                    <AnswerBody text={turn.answer} turnIndex={i} citations={turn.citations ?? []} />
                  )}

                  {turn.error && (
                    <p role="alert" className="text-sm text-red-700">
                      {turn.error}
                    </p>
                  )}

                  {!turn.streaming && (turn.answer || turn.error) && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {turn.answer && (
                        <PillButton onClick={() => copy(turn.answer)} icon={<CopyIcon className="h-3.5 w-3.5" />}>
                          Copy
                        </PillButton>
                      )}
                      <PillButton
                        onClick={() => redo(i, false)}
                        disabled={loading}
                        icon={<RefreshIcon className="h-3.5 w-3.5" />}
                      >
                        Regenerate
                      </PillButton>
                      {/* Only useful for real answers (not "not found" or errors). */}
                      {turn.citations && turn.citations.length > 0 && (
                        <PillButton
                          onClick={() => redo(i, true)}
                          disabled={loading}
                          icon={<ShortenIcon className="h-3.5 w-3.5" />}
                        >
                          Make shorter
                        </PillButton>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer, docked at the bottom */}
      <div className="border-t border-zinc-200 bg-page">
        <form onSubmit={handleSubmit} className="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 py-3">
          <label htmlFor="question" className="sr-only">
            Your question
          </label>
          <input
            id="question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={1000}
            placeholder="Ask about your documents…"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-full border border-zinc-300 bg-white px-4 py-2.5 text-sm text-ink placeholder:text-ink-muted focus-visible:border-brand"
          />
          <button
            type="submit"
            aria-label="Send question"
            disabled={loading || !question.trim()}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-from to-brand-to text-white shadow-sm hover:opacity-90 disabled:opacity-40"
          >
            <SendIcon className="h-5 w-5" />
          </button>
        </form>
      </div>

      {/* Toast (e.g. "Copied to clipboard"), announced politely to screen readers */}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 flex justify-center">
        {toast && (
          <p className="rounded-full bg-ink px-4 py-2 text-sm text-white shadow-lg motion-safe:animate-fade-in">
            {toast}
          </p>
        )}
      </div>
    </section>
  );
}

function AssistantAvatar() {
  return (
    <span
      aria-hidden="true"
      className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-from to-brand-to text-white"
    >
      <SparkleIcon className="h-4 w-4" />
    </span>
  );
}

// Three dots fading 0.4 -> 1, staggered. Static under prefers-reduced-motion.
function TypingIndicator() {
  return (
    <span className="flex h-5 items-center gap-1" role="status">
      <span className="sr-only">Assistant is typing</span>
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          aria-hidden="true"
          style={{ animationDelay: `${delay}ms` }}
          className="h-2 w-2 rounded-full bg-brand-from opacity-70 motion-safe:animate-typing"
        />
      ))}
    </span>
  );
}

function PillButton({
  children,
  icon,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-ink-muted hover:border-brand/40 hover:bg-brand/5 hover:text-brand disabled:opacity-50"
    >
      {icon}
      {children}
    </button>
  );
}

// Answer text with inline [n] badges, followed by the context cards for the cited sources.
function AnswerBody({ text, turnIndex, citations }: { text: string; turnIndex: number; citations: Citation[] }) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const toggle = (n: number) =>
    setExpanded((open) => {
      const next = new Set(open);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });

  // Clicking [n] in the text opens that source's card and scrolls to it.
  const openSource = (n: number) => {
    setExpanded((open) => new Set(open).add(n));
    document.getElementById(`source-${turnIndex}-${n}`)?.scrollIntoView({ block: "nearest" });
  };

  // While streaming, "[1, 3]" hasn't been cleaned up by the server yet, so split it into "[1][3]" here too.
  const normalized = text.replace(/\[(\d+(?:\s*,\s*\d+)+)\]/g, (_m, list: string) =>
    list
      .split(",")
      .map((n) => `[${n.trim()}]`)
      .join(""),
  );
  const cited = new Set(citations.map((c) => c.n));

  return (
    <>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
        {normalized.split(/(\[\d+\])/g).map((part, i) => {
          const match = part.match(/^\[(\d+)\]$/);
          if (!match) return <span key={i}>{part}</span>;
          const n = Number(match[1]);
          // Before citations arrive (or for an unknown number) show plain text, not a dead button.
          if (!cited.has(n)) return <span key={i}>{part}</span>;
          return (
            <button
              key={i}
              type="button"
              onClick={() => openSource(n)}
              aria-label={`Source ${n}`}
              className="mx-0.5 rounded-md border border-info/30 bg-info/10 px-1.5 align-baseline text-xs font-semibold text-brand hover:bg-info/20"
            >
              {n}
            </button>
          );
        })}
      </p>

      {citations.length > 0 && (
        <div className="mt-4 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Sources</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {citations.map((c) => (
              <ContextCard
                key={c.n}
                citation={c}
                id={`source-${turnIndex}-${c.n}`}
                open={expanded.has(c.n)}
                onToggle={() => toggle(c.n)}
              />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

// A small card per source: document name, location, and a snippet that expands to the full chunk.
function ContextCard({
  citation,
  id,
  open,
  onToggle,
}: {
  citation: Citation;
  id: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <li id={id} className={`rounded-xl border bg-zinc-50 ${open ? "border-brand/40 sm:col-span-2" : "border-zinc-200"}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`${id}-text`}
        className="flex w-full items-start gap-2 rounded-xl p-3 text-left"
      >
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-info/10 text-xs font-semibold text-brand">
          {citation.n}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-ink">{citation.documentName}</span>
          <span className="block text-xs text-ink-muted">{citation.location}</span>
          {!open && <span className="mt-1 line-clamp-2 block text-xs text-ink-muted">{citation.content}</span>}
        </span>
        <ChevronIcon className={`mt-0.5 h-4 w-4 shrink-0 text-ink-muted ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <blockquote
          id={`${id}-text`}
          className="mx-3 mb-3 max-h-72 overflow-y-auto whitespace-pre-wrap border-l-2 border-info/40 pl-3 text-xs leading-relaxed text-ink-muted"
        >
          {citation.content}
        </blockquote>
      )}
    </li>
  );
}
