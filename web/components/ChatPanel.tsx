"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { FileText } from "lucide-react";
import { CopyIcon, RefreshIcon, SendIcon, ShortenIcon, SparkleIcon } from "@/components/icons";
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

// Answer text with inline [n] badges, followed by one compact source chip per cited file.
function AnswerBody({ text, turnIndex, citations }: { text: string; turnIndex: number; citations: Citation[] }) {
  const [highlighted, setHighlighted] = useState<string | null>(null);

  // Clear the chip highlight shortly after an [n] badge is clicked.
  useEffect(() => {
    if (!highlighted) return;
    const timer = setTimeout(() => setHighlighted(null), 1500);
    return () => clearTimeout(timer);
  }, [highlighted]);

  const sources = groupByFile(citations);
  const chipId = (documentId: string) => `source-${turnIndex}-${documentId}`;

  // Clicking [n] in the text scrolls to that file's chip and briefly highlights it.
  const showSource = (documentId: string) => {
    setHighlighted(documentId);
    document.getElementById(chipId(documentId))?.scrollIntoView({ block: "nearest" });
  };

  // While streaming, "[1, 3]" hasn't been cleaned up by the server yet, so split it into "[1][3]" here too.
  const normalized = text.replace(/\[(\d+(?:\s*,\s*\d+)+)\]/g, (_m, list: string) =>
    list
      .split(",")
      .map((n) => `[${n.trim()}]`)
      .join(""),
  );
  const byNumber = new Map(citations.map((c) => [c.n, c]));

  return (
    <>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
        {normalized.split(/(\[\d+\])/g).map((part, i) => {
          const match = part.match(/^\[(\d+)\]$/);
          if (!match) return <span key={i}>{part}</span>;
          const n = Number(match[1]);
          const citation = byNumber.get(n);
          // Before citations arrive (or for an unknown number) show plain text, not a dead button.
          if (!citation) return <span key={i}>{part}</span>;
          return (
            <button
              key={i}
              type="button"
              onClick={() => showSource(citation.documentId)}
              aria-label={`Source ${n}: ${citation.documentName}`}
              className="mx-0.5 rounded-md border border-info/30 bg-info/10 px-1.5 align-baseline text-xs font-semibold text-brand hover:bg-info/20"
            >
              {n}
            </button>
          );
        })}
      </p>

      {sources.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Sources</p>
          <ul className="flex flex-wrap gap-2">
            {sources.map((source) => (
              <SourceChip
                key={source.documentId}
                id={chipId(source.documentId)}
                source={source}
                highlighted={highlighted === source.documentId}
              />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

type Source = {
  documentId: string;
  documentName: string;
  numbers: number[]; // the [n] markers that point to this file
  locations: string[];
  best: Citation; // the most similar chunk from this file
};

// One entry per file, in order of first citation. The snippet comes from the best-matching chunk.
function groupByFile(citations: Citation[]): Source[] {
  const sources = new Map<string, Source>();
  for (const c of citations) {
    const source = sources.get(c.documentId);
    if (!source) {
      sources.set(c.documentId, {
        documentId: c.documentId,
        documentName: c.documentName,
        numbers: [c.n],
        locations: [c.location],
        best: c,
      });
      continue;
    }
    source.numbers.push(c.n);
    if (!source.locations.includes(c.location)) source.locations.push(c.location);
    if (c.similarity > source.best.similarity) source.best = c;
  }
  return [...sources.values()];
}

// First ~120 characters of the chunk, cut at a word boundary.
function snippet(content: string, max = 120) {
  const flat = content.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

// A compact chip: file icon, name and [n] numbers, plus a two-line snippet.
// The location (page / rows / path) is only in the tooltip.
function SourceChip({ id, source, highlighted }: { id: string; source: Source; highlighted: boolean }) {
  return (
    <li
      id={id}
      title={`${source.documentName}: ${source.locations.join(", ")}`}
      className={`w-60 max-w-full rounded-lg border bg-white px-3 py-2 text-xs transition-shadow ${
        highlighted ? "border-brand ring-2 ring-brand/30" : "border-gray-200"
      }`}
    >
      <div className="flex items-center gap-1.5">
        <FileText size={14} aria-hidden="true" className="shrink-0 text-brand" />
        <span className="min-w-0 flex-1 truncate font-semibold text-ink">{source.documentName}</span>
        <span className="shrink-0 font-semibold text-brand">
          <span className="sr-only">Cited as </span>
          {source.numbers.map((n) => `[${n}]`).join("")}
        </span>
      </div>
      <p className="mt-1 line-clamp-2 text-gray-500">{snippet(source.best.content)}</p>
    </li>
  );
}
