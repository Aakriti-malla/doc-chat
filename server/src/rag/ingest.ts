import { HttpError } from "../errors.js";
import { embedTexts } from "../gemini.js";
import { STORAGE_BUCKET, supabaseAdmin } from "../supabase.js";
import { fileToChunks } from "./extract.js";

const INSERT_BATCH_SIZE = 100;
const MAX_FILE_BYTES = 20 * 1024 * 1024; // same limit as the Storage bucket

type IngestInput = { documentId: string; userId: string; name: string; storagePath: string };

// The upload pipeline: download -> parse (PDF/TXT/MD/CSV/JSON/HTML/DOCX) into chunks -> embed -> store.
// Each chunk is embedded exactly once, here, and never again.
export async function ingestDocument({ documentId, userId, name, storagePath }: IngestInput) {
  // 1. Download the file the browser uploaded to Storage.
  const { data: file, error: downloadError } = await supabaseAdmin.storage
    .from(STORAGE_BUCKET)
    .download(storagePath);
  if (downloadError) throw new Error(`Could not download file: ${downloadError.message}`);
  if (file.size > MAX_FILE_BYTES) throw new HttpError(413, "Files must be 20 MB or smaller.");

  // Record the real file size now, so the list shows it even if a later step fails.
  const { error: sizeError } = await supabaseAdmin
    .from("documents")
    .update({ size_bytes: file.size })
    .eq("id", documentId)
    .eq("user_id", userId);
  if (sizeError) throw new Error(`Could not update document: ${sizeError.message}`);

  // 2-3. Parse the file into chunks, each tagged with its location (page, row range, or JSON path).
  const { pageCount, chunks } = await fileToChunks(new Uint8Array(await file.arrayBuffer()), name);
  if (chunks.length === 0) {
    throw new HttpError(422, "No text found in this file. Scanned (image-only) PDFs are not supported.");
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
    location: chunk.location,
    chunk_index: chunk.chunkIndex,
    embedding: embeddings[i],
  }));

  for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
    const { error } = await supabaseAdmin.from("chunks").insert(rows.slice(i, i + INSERT_BATCH_SIZE));
    if (error) throw new Error(`Could not save chunks: ${error.message}`);
  }

  // 6. Mark the document as ready, with its chunk count for the document list.
  const { error: updateError } = await supabaseAdmin
    .from("documents")
    .update({ status: "ready", page_count: pageCount, chunk_count: chunks.length })
    .eq("id", documentId)
    .eq("user_id", userId);
  if (updateError) throw new Error(`Could not update document: ${updateError.message}`);

  return { pageCount, chunkCount: chunks.length };
}
