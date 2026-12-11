import { embedTexts } from "../gemini.js";
import { supabaseAdmin } from "../supabase.js";

export type RetrievedChunk = {
  id: number;
  document_id: string;
  document_name: string;
  location: string;
  content: string;
  similarity: number;
};

const TOP_K = 5;
const MAX_CONTEXT_CHARS = 3000 * 4; // ~3,000 tokens (chars / 4)
const MIN_CHUNK_CHARS = 500; // don't bother adding a tiny truncated tail

// Cosine similarity (0..1) a chunk needs to be used. Measured with gemini-embedding-001:
// related questions scored ~0.70-0.78, unrelated ones ~0.52-0.61. Override with SIMILARITY_THRESHOLD.
export const SIMILARITY_THRESHOLD = Number(process.env.SIMILARITY_THRESHOLD ?? 0.6);

// Finds the user's most relevant chunks for a question.
// Returns [] when nothing is similar enough; the caller then skips the LLM.
export async function retrieveChunks(userId: string, question: string): Promise<RetrievedChunk[]> {
  const [queryEmbedding] = await embedTexts([question], "RETRIEVAL_QUERY");

  const { data, error } = await supabaseAdmin.rpc("match_chunks", {
    query_embedding: queryEmbedding,
    match_user_id: userId,
    match_count: TOP_K,
  });
  if (error) throw new Error(`Search failed: ${error.message}`);

  const matches = (data as RetrievedChunk[]).filter((c) => c.similarity >= SIMILARITY_THRESHOLD);

  // Keep the best chunks until the ~3,000-token context budget is used up.
  const selected: RetrievedChunk[] = [];
  let usedChars = 0;
  for (const chunk of matches) {
    const remaining = MAX_CONTEXT_CHARS - usedChars;
    if (chunk.content.length <= remaining) {
      selected.push(chunk);
      usedChars += chunk.content.length;
    } else {
      if (remaining >= MIN_CHUNK_CHARS) {
        selected.push({ ...chunk, content: chunk.content.slice(0, remaining) });
      }
      break;
    }
  }

  return selected;
}
