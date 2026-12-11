import type { PageText } from "./extract.js";

// location is shown in citations, e.g. "page 3", "rows 51–100", "$.users".
export type Chunk = { content: string; location: string; chunkIndex: number };

// We estimate tokens as characters / 4 (a common rule of thumb for English text).
const CHARS_PER_TOKEN = 4;
export const CHUNK_CHARS = 800 * CHARS_PER_TOKEN; // ~800 tokens per chunk
const OVERLAP_CHARS = 100 * CHARS_PER_TOKEN; // ~100 tokens shared between neighbouring chunks

// Splits each page into ~800-token chunks. Chunks never cross a page boundary,
// so every chunk has exactly one page number for its citation.
export function chunkPages(pages: PageText[]): Chunk[] {
  const chunks: Chunk[] = [];

  for (const { page, text } of pages) {
    const clean = text
      .replace(/[ \t]+/g, " ") // collapse runs of spaces/tabs
      .replace(/\n{3,}/g, "\n\n") // collapse big gaps
      .trim();
    if (!clean) continue; // skip blank pages

    for (const content of splitText(clean)) {
      chunks.push({ content, location: `page ${page}`, chunkIndex: chunks.length });
    }
  }

  return chunks;
}

// Sliding window over the text: take CHUNK_CHARS, step back OVERLAP_CHARS, repeat.
// Window edges are moved to the nearest space/newline so words aren't cut in half.
export function splitText(text: string): string[] {
  if (text.length <= CHUNK_CHARS) return [text];

  const pieces: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + CHUNK_CHARS, text.length);

    if (end < text.length) {
      const window = text.slice(start, end);
      const lastBreak = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(" "));
      // Only use the break if it doesn't make the chunk too short.
      if (lastBreak > CHUNK_CHARS / 2) end = start + lastBreak;
    }

    pieces.push(text.slice(start, end).trim());
    if (end >= text.length) break;

    // Start the next chunk OVERLAP_CHARS earlier, at the beginning of a word.
    start = end - OVERLAP_CHARS;
    const nextSpace = text.indexOf(" ", start);
    if (nextSpace !== -1 && nextSpace < end) start = nextSpace + 1;
  }

  return pieces.filter((piece) => piece.length > 0);
}
