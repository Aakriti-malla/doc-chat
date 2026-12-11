import { embedTexts } from "../gemini.js";
import { STORAGE_BUCKET, supabaseAdmin } from "../supabase.js";
import { chunkPages } from "./chunk.js";
import { extractPages } from "./extract.js";

const INSERT_BATCH_SIZE = 100;

type IngestInput = { documentId: string; userId: string; name: string; storagePath: string };

// The upload pipeline: download -> extract text per page -> chunk -> embed -> store.
// Each chunk is embedded exactly once, here, and never again.
export async function ingestDocument({ documentId, userId, name, storagePath }: IngestInput) {
  // 1. Download the file the browser uploaded to Storage.
  const { data: file, error: downloadError } = await supabaseAdmin.storage
    .from(STORAGE_BUCKET)
    .download(storagePath);
  if (downloadError) throw new Error(`Could not download file: ${downloadError.message}`);

  // 2. Extract text, page by page.
  const { pageCount, pages } = await extractPages(new Uint8Array(await file.arrayBuffer()), name);

  // 3. Split into chunks, each tagged with its page number.
  const chunks = chunkPages(pages);
  if (chunks.length === 0) {
    throw new Error("No text found in this file. Scanned (image-only) PDFs are not supported.");
  }

  // 4. Embed every chunk (in batches).
  const embeddings = await embedTexts(
    chunks.map((chunk) => chunk.content),
    "RETRIEVAL_DOCUMENT",
  );

  // 5. Store chunks + embeddings.
  const rows = chunks.map((chunk, i) => ({
    document_id: documentId,
    user_id: userId,
    content: chunk.content,
    page: chunk.page,
    chunk_index: chunk.chunkIndex,
    embedding: embeddings[i],
  }));

  for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
    const { error } = await supabaseAdmin.from("chunks").insert(rows.slice(i, i + INSERT_BATCH_SIZE));
    if (error) throw new Error(`Could not save chunks: ${error.message}`);
  }

  // 6. Mark the document as ready.
  const { error: updateError } = await supabaseAdmin
    .from("documents")
    .update({ status: "ready", page_count: pageCount })
    .eq("id", documentId)
    .eq("user_id", userId);
  if (updateError) throw new Error(`Could not update document: ${updateError.message}`);

  return { pageCount, chunkCount: chunks.length };
}
