"use client";

import { useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/api";

type Citation = {
  n: number;
  documentId: string;
  documentName: string;
  page: number;
  content: string;
  similarity: number;
};

type Turn = {
  question: string;
  answer?: string;
  citations?: Citation[];
  error?: string;
};

// Right panel: ask a question, get an answer with [n] citations and a sources list.
// Each question is answered on its own (no chat history is sent to the model).
export function ChatPanel() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || loading) return;

    setQuestion("");
    setLoading(true);
    setTurns((t) => [...t, { question: q }]);

    let result: Partial<Turn>;
    try {
      result = await apiFetch<{ answer: string; citations: Citation[] }>("/chat", {
        method: "POST",
        body: JSON.stringify({ question: q }),
      });
    } catch (err) {
      result = { error: (err as Error).message };
    }

    // Fill in the answer on the last turn.
    setTurns((t) => t.map((turn, i) => (i === t.length - 1 ? { ...turn, ...result } : turn)));
    setLoading(false);
  }

  return (
    <section className="flex min-h-0 flex-col p-4">
      <h2 className="mb-3 text-sm font-semibold text-zinc-900">Chat</h2>

      <div className="flex-1 space-y-6 overflow-y-auto pb-4">
        {turns.length === 0 && (
          <p className="text-sm text-zinc-500">
            Ask a question about your documents. Answers cite their sources like [1].
          </p>
        )}

        {turns.map((turn, i) => (
          <div key={i} className="space-y-2">
            <p className="ml-auto w-fit max-w-[80%] rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white">
              {turn.question}
            </p>

            {turn.error && <p className="text-sm text-red-600">{turn.error}</p>}
            {!turn.error && turn.answer === undefined && (
              <p className="text-sm text-zinc-500">Thinking…</p>
            )}

            {turn.answer !== undefined && (
              <div className="max-w-[90%] rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900">
                <p className="whitespace-pre-wrap">
                  <AnswerText text={turn.answer} turnIndex={i} />
                </p>
                {turn.citations && turn.citations.length > 0 && (
                  <Sources citations={turn.citations} turnIndex={i} />
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2 border-t border-zinc-200 pt-3">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={1000}
          placeholder="Ask about your documents…"
          className="flex-1 rounded-md border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-500"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm text-white hover:bg-zinc-700 disabled:opacity-50"
        >
          Ask
        </button>
      </form>
    </section>
  );
}

// Renders the answer, turning each "[n]" into a small link that jumps to source n.
function AnswerText({ text, turnIndex }: { text: string; turnIndex: number }) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <>
      {parts.map((part, i) => {
        const match = part.match(/^\[(\d+)\]$/);
        if (!match) return <span key={i}>{part}</span>;
        return (
          <a
            key={i}
            href={`#source-${turnIndex}-${match[1]}`}
            className="mx-0.5 rounded bg-zinc-100 px-1 text-xs font-medium text-zinc-700 hover:bg-zinc-200"
          >
            {match[1]}
          </a>
        );
      })}
    </>
  );
}

// Sources panel: document name, page, and the exact chunk text that was used.
function Sources({ citations, turnIndex }: { citations: Citation[]; turnIndex: number }) {
  return (
    <div className="mt-3 space-y-2 border-t border-zinc-100 pt-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Sources</p>
      {citations.map((c) => (
        <details
          key={c.n}
          id={`source-${turnIndex}-${c.n}`}
          className="rounded-md bg-zinc-50 px-2 py-1 text-xs"
        >
          <summary className="cursor-pointer text-zinc-700">
            <span className="font-medium">[{c.n}]</span> {c.documentName} · page {c.page}
          </summary>
          <blockquote className="mt-1 whitespace-pre-wrap border-l-2 border-zinc-300 pl-2 text-zinc-600">
            {c.content}
          </blockquote>
        </details>
      ))}
    </div>
  );
}
