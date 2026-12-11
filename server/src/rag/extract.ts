import { extractText, getDocumentProxy } from "unpdf";

export type PageText = { page: number; text: string };

// Turns a file into plain text, one entry per page.
// PDFs keep their real page numbers. TXT/MD files have no pages, so they count as page 1.
// Limitation: PDF tables come out as flattened text (cells separated by spaces/newlines),
// and scanned PDFs (images only) have no text at all.
export async function extractPages(
  data: Uint8Array,
  fileName: string,
): Promise<{ pageCount: number; pages: PageText[] }> {
  if (fileName.toLowerCase().endsWith(".pdf")) {
    const pdf = await getDocumentProxy(data);
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    return {
      pageCount: totalPages,
      pages: text.map((pageText, i) => ({ page: i + 1, text: pageText })),
    };
  }

  const text = new TextDecoder("utf-8").decode(data);
  return { pageCount: 1, pages: [{ page: 1, text }] };
}
