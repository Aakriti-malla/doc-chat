import { Router } from "express";
import { ingestDocument } from "../rag/ingest";
import { supabaseAdmin } from "../supabase";

export const documentsRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_EXTENSIONS = [".pdf", ".txt", ".md"];

// GET /documents: the signed-in user's documents, newest first.
documentsRouter.get("/", async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from("documents")
    .select("id, name, version, status, page_count, created_at")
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
  const validName =
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= 200 &&
    ALLOWED_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));
  const validPath =
    typeof storagePath === "string" &&
    storagePath.startsWith(`${userId}/${documentId}/`) &&
    !storagePath.includes("..");

  if (!UUID_RE.test(documentId) || !validName || !validPath) {
    res.status(400).json({ error: "Invalid document id, name, or storage path" });
    return;
  }

  const { error: insertError } = await supabaseAdmin.from("documents").insert({
    id: documentId,
    user_id: userId,
    name,
    storage_path: storagePath,
    status: "processing",
  });

  if (insertError) {
    // 23505 = unique violation (same id, or same name+version until Phase 6 adds versioning)
    const status = insertError.code === "23505" ? 409 : 500;
    console.error("Create document failed:", insertError.message);
    res.status(status).json({ error: "Could not create document" });
    return;
  }

  try {
    const started = Date.now();
    const { pageCount, chunkCount } = await ingestDocument({ documentId, userId, name, storagePath });
    console.log(
      `Processed "${name}": ${pageCount} pages, ${chunkCount} chunks in ${Date.now() - started}ms`,
    );
    res.json({ id: documentId, status: "ready", pageCount, chunkCount });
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

    res.status(500).json({ error: `Processing failed: ${message}` });
  }
});
