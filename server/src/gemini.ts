import { ApiError, GoogleGenAI } from "@google/genai";
import { env } from "./env.js";

// 30s timeout per request so a stuck call fails (and is retried) instead of hanging.
export const ai = new GoogleGenAI({
  apiKey: env.GEMINI_API_KEY,
  httpOptions: { timeout: 30_000 },
});

export const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIMENSIONS = 768; // must match vector(768) in schema.sql

// How many texts to send per embedding request. Kept small so one request
// stays well under the free tier's tokens-per-minute limit.
const EMBED_BATCH_SIZE = 20;

type EmbedTask = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

// Embeds many texts, in batches, and returns one vector per text (same order).
// Use RETRIEVAL_DOCUMENT for chunks and RETRIEVAL_QUERY for user questions.
export async function embedTexts(texts: string[], taskType: EmbedTask): Promise<number[][]> {
  const vectors: number[][] = [];

  for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
    const batch = texts.slice(i, i + EMBED_BATCH_SIZE);

    const response = await withRetry(() =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: batch,
        config: { taskType, outputDimensionality: EMBEDDING_DIMENSIONS },
      }),
    );

    const embeddings = response.embeddings ?? [];
    if (embeddings.length !== batch.length) {
      throw new Error(`Expected ${batch.length} embeddings, got ${embeddings.length}`);
    }
    for (const embedding of embeddings) {
      vectors.push(embedding.values ?? []);
    }
  }

  return vectors;
}

// True when Google says a quota is used up for a long time (e.g. the free tier's requests-per-day
// limit). Retrying a few seconds later can't help, so we fail fast with a clear message instead.
export function isQuotaExhausted(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 429) return false;
  if (/PerDay/i.test(err.message)) return true;
  const delaySeconds = Number(err.message.match(/retryDelay[^0-9]*(\d+)s/)?.[1] ?? 0);
  return delaySeconds > 60;
}

// Retries temporary failures with growing waits: short rate limits (429), Google server errors
// (500/503/504), and network problems (dropped connection, timeout). Fails at once on other errors,
// on long quota exhaustion, and when the caller cancelled the request (signal aborted).
export async function withRetry<T>(fn: () => Promise<T>, attempts = 4, signal?: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const retryable =
        err instanceof ApiError ? [429, 500, 503, 504].includes(err.status) : true; // non-API = network
      if (!retryable || isQuotaExhausted(err) || signal?.aborted || attempt >= attempts) throw err;

      const reason = err instanceof ApiError ? err.status : (err as Error).message;
      const waitMs = 2000 * 2 ** (attempt - 1); // 2s, 4s, 8s
      console.warn(`Gemini error (${reason}); retrying in ${waitMs / 1000}s (attempt ${attempt}/${attempts})`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}
