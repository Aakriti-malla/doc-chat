import { extractText, getDocumentProxy } from "unpdf";
import { HttpError } from "../errors.js";
import { chunkPages, type Chunk } from "./chunk.js";
import { chunkCsv } from "./csv.js";
import { chunkJson } from "./json.js";

export type PageText = { page: number; text: string };

export const ALLOWED_EXTENSIONS = [".pdf", ".txt", ".md", ".csv", ".json"];

export function fileExtension(fileName: string) {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot).toLowerCase();
}

// Turns an uploaded file into citation-ready chunks, choosing the parser by file type.
// pageCount is set for PDF/TXT/MD only (shown as "N pages" in the document list).
export async function fileToChunks(
  data: Uint8Array,
  fileName: string,
): Promise<{ pageCount: number | null; chunks: Chunk[] }> {
  const ext = fileExtension(fileName);

  if (ext === ".pdf") {
    // Check the content, not just the name: every PDF starts with "%PDF-".
    if (new TextDecoder().decode(data.subarray(0, 5)) !== "%PDF-") {
      throw new HttpError(422, "This file doesn't look like a PDF.");
    }
    const { pageCount, pages } = await extractPdfPages(data);
    return { pageCount, chunks: chunkPages(pages) };
  }

  const text = decodeUtf8(data);
  if (ext === ".csv") return { pageCount: null, chunks: chunkCsv(text).chunks };
  if (ext === ".json") return { pageCount: null, chunks: chunkJson(text) };

  // TXT/MD files have no pages, so they count as page 1.
  return { pageCount: 1, chunks: chunkPages([{ page: 1, text }]) };
}

// PDF text, one entry per page, with real page numbers.
// Limitation: tables come out as flattened text, and scanned (image-only) PDFs have no text.
async function extractPdfPages(data: Uint8Array) {
  const pdf = await getDocumentProxy(data);
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  return {
    pageCount: totalPages,
    pages: text.map((pageText, i): PageText => ({ page: i + 1, text: pageText })),
  };
}

// Text formats must be valid UTF-8; anything else is probably a binary file with the wrong extension.
function decodeUtf8(data: Uint8Array) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new HttpError(422, "This file isn't readable text. Please upload a UTF-8 text file.");
  }
}
