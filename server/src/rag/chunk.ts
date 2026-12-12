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

// For files without pages (DOCX, HTML): packs whole paragraphs into ~800-token chunks.
// location = the paragraph range, e.g. "paragraphs 4–12" (numbered from 1 in reading order).
// A single paragraph longer than a chunk is split with the sliding window.
export function chunkParagraphs(text: string): Chunk[] {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/[ \t]+/g, " ").trim())
    .filter((p) => p.length > 0);

  const chunks: Chunk[] = [];
  const push = (content: string, first: number, last: number) =>
    chunks.push({
      content,
      location: first === last ? `paragraph ${first}` : `paragraphs ${first}–${last}`,
      chunkIndex: chunks.length,
    });

  let current: string[] = [];
  let first = 1;
  const flush = (last: number) => {
    if (current.length > 0) push(current.join("\n\n"), first, last);
    current = [];
  };

  paragraphs.forEach((paragraph, i) => {
    const number = i + 1;
    if (paragraph.length > CHUNK_CHARS) {
      flush(number - 1);
      for (const piece of splitText(paragraph)) push(piece, number, number);
      return;
    }
    const size = current.join("\n\n").length + paragraph.length + 2;
    if (current.length > 0 && size > CHUNK_CHARS) flush(number - 1);
    if (current.length === 0) first = number;
    current.push(paragraph);
  });
  flush(paragraphs.length);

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
