import { Router } from "express";
import { HttpError } from "../errors.js";
import { isQuotaExhausted } from "../gemini.js";
import { ALLOWED_EXTENSIONS, fileExtension } from "../rag/extract.js";
import { ingestDocument } from "../rag/ingest.js";
import { STORAGE_BUCKET, supabaseAdmin } from "../supabase.js";

export const documentsRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /documents: the signed-in user's documents, newest first.
documentsRouter.get("/", async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from("documents")
    .select("id, name, version, status, page_count, size_bytes, chunk_count, created_at")
    .eq("user_id", req.userId!)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("List documents failed:", error.message);
    res.status(500).json({ error: "Could not load documents" });
    return;
  }

  res.json({ documents: data });
});

// POST /documents/:id/process  body: { name, storagePath }
// Called by the browser right after it uploads the file to Storage.
// Creates the document row (status "processing"), runs the pipeline, then sets "ready" or "failed".
// The request stays open until processing finishes.
documentsRouter.post("/:id/process", async (req, res) => {
  const userId = req.userId!;
  const documentId = req.params.id;
  const { name, storagePath } = req.body ?? {};

  // Validate input. The file must live in this user's folder for this document id.
  const validName = typeof name === "string" && name.length > 0 && name.length <= 200;
  if (validName && !ALLOWED_EXTENSIONS.includes(fileExtension(name))) {
    res.status(415).json({ error: "Only TXT, MD, CSV, JSON, HTML, PDF and DOCX files are supported." });
    return;
  }
  const validPath =
    typeof storagePath === "string" &&
    storagePath.startsWith(`${userId}/${documentId}/`) &&
    !storagePath.includes("..");

  if (!UUID_RE.test(documentId) || !validName || !validPath) {
    res.status(400).json({ error: "Invalid document id, name, or storage path" });
    return;
  }

  // Versioning: same file name as an existing document -> next version number.
  const { data: latest, error: latestError } = await supabaseAdmin
    .from("documents")
    .select("version")
    .eq("user_id", userId)
    .eq("name", name)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestError) {
    console.error("Version lookup failed:", latestError.message);
    res.status(500).json({ error: "Could not create document" });
    return;
  }
  const version = (latest?.version ?? 0) + 1;

  const { error: insertError } = await supabaseAdmin.from("documents").insert({
    id: documentId,
    user_id: userId,
    name,
    version,
    storage_path: storagePath,
    status: "processing",
  });

  if (insertError) {
    // 23505 = unique violation: same id reused, or two uploads of the same name at the same moment.
    const status = insertError.code === "23505" ? 409 : 500;
    console.error("Create document failed:", insertError.message);
    res.status(status).json({ error: "Could not create document" });
    return;
  }

  try {
    const started = Date.now();
    const { pageCount, chunkCount } = await ingestDocument({ documentId, userId, name, storagePath });
    console.log(
      `Processed "${name}" v${version}: ${pageCount ?? "-"} pages, ${chunkCount} chunks in ${Date.now() - started}ms`,
    );

    // The new version is ready, so older versions (rows, chunks, files) are no longer needed.
    // If this cleanup fails, retrieval still only uses the latest version, so we just log it.
    if (version > 1) {
      try {
        const { data: older, error } = await supabaseAdmin
          .from("documents")
          .select("id, storage_path")
          .eq("user_id", userId)
          .eq("name", name)
          .lt("version", version);
        if (error) throw new Error(error.message);
        await deleteDocumentRows(userId, older ?? []);
      } catch (cleanupError) {
        console.error(`Deleting old versions of "${name}" failed:`, cleanupError);
      }
    }

    res.json({ id: documentId, status: "ready", version, pageCount, chunkCount });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error(`Processing "${name}" failed:`, message);

    // Remove any partial chunks and mark the document as failed.
    await supabaseAdmin.from("chunks").delete().eq("document_id", documentId).eq("user_id", userId);
    await supabaseAdmin
      .from("documents")
      .update({ status: "failed" })
      .eq("id", documentId)
      .eq("user_id", userId);

    // Only HttpError messages are user-safe; internal details stay in the server log above.
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
    } else if (isQuotaExhausted(err)) {
      res.status(429).json({ error: "The AI service's free daily limit has been reached. Please try again later." });
    } else {
      res.status(500).json({ error: "We couldn't process this file. Please try again." });
    }
  }
});

// DELETE /documents/:id: hard-deletes the document and ALL its versions:
// files in Storage, document rows, and (via ON DELETE CASCADE) every chunk and embedding.
documentsRouter.delete("/:id", async (req, res) => {
  const userId = req.userId!;
  const documentId = req.params.id;

  if (!UUID_RE.test(documentId)) {
    res.status(400).json({ error: "Invalid document id" });
    return;
  }

  const { data: doc, error: findError } = await supabaseAdmin
    .from("documents")
    .select("name")
    .eq("id", documentId)
    .eq("user_id", userId)
    .maybeSingle();

  if (findError || !doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  const { data: versions, error: versionsError } = await supabaseAdmin
    .from("documents")
    .select("id, storage_path")
    .eq("user_id", userId)
    .eq("name", doc.name);

  if (versionsError) {
    res.status(500).json({ error: "Could not delete document" });
    return;
  }

  try {
    await deleteDocumentRows(userId, versions ?? []);
  } catch (err) {
    console.error(`Deleting "${doc.name}" failed:`, err);
    res.status(500).json({ error: "Could not delete document" });
    return;
  }

  console.log(`Deleted "${doc.name}" (${versions?.length ?? 0} version(s))`);
  res.json({ deleted: versions?.length ?? 0 });
});

// Removes files first, then rows. If file removal fails we stop, so we never
// leave a user's file in Storage after its database row is gone.
async function deleteDocumentRows(userId: string, docs: { id: string; storage_path: string }[]) {
  if (docs.length === 0) return;

  const { error: storageError } = await supabaseAdmin.storage
    .from(STORAGE_BUCKET)
    .remove(docs.map((d) => d.storage_path));
  if (storageError) throw new Error(`Could not delete files: ${storageError.message}`);

  const { error: dbError } = await supabaseAdmin
    .from("documents")
    .delete()
    .eq("user_id", userId)
    .in(
      "id",
      docs.map((d) => d.id),
    );
  if (dbError) throw new Error(`Could not delete document rows: ${dbError.message}`);
}
