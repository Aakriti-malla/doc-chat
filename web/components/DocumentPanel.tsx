"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { CloseIcon } from "@/components/icons";
import { apiFetch } from "@/lib/api";
import { supabase } from "@/lib/supabase";

export type DocumentRow = {
  id: string;
  name: string;
  version: number;
  status: "processing" | "ready" | "failed";
  page_count: number | null;
  created_at: string;
};

const MAX_BYTES = 20 * 1024 * 1024; // 20 MB, same as the Storage bucket limit
const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
};

const STATUS_STYLES: Record<DocumentRow["status"], string> = {
  processing: "border-amber-300 bg-amber-50 text-amber-800",
  ready: "border-ready/40 bg-ready/10 text-ready-text",
  failed: "border-red-300 bg-red-50 text-red-700",
};

async function fetchDocuments() {
  const data = await apiFetch<{ documents: DocumentRow[] }>("/documents");
  return data.documents;
}

// Documents drawer: upload a file and see each document's processing status.
export function DocumentPanel({ userId, onClose }: { userId: string; onClose: () => void }) {
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadDocuments = useCallback(
    () =>
      fetchDocuments()
        .then(setDocuments)
        .catch((err: Error) => setError(err.message)),
    [],
  );

  useEffect(() => {
    fetchDocuments()
      .then(setDocuments)
      .catch((err: Error) => setError(err.message));
  }, []);

  // While anything is processing, refresh the list every 3 seconds.
  const anyProcessing = documents.some((doc) => doc.status === "processing");
  useEffect(() => {
    if (!anyProcessing) return;
    const timer = setInterval(loadDocuments, 3000);
    return () => clearInterval(timer);
  }, [anyProcessing, loadDocuments]);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow choosing the same file again later
    if (!file) return;
    setError(null);

    // 1. Check type and size in the browser (the bucket enforces the same rules).
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const contentType = CONTENT_TYPES[extension];
    if (!contentType) return setError("Only PDF, TXT, MD, CSV and JSON files are supported.");
    if (file.size > MAX_BYTES) return setError("Files must be 20 MB or smaller.");

    // 2. Upload straight to Supabase Storage (avoids Vercel's 4.5 MB request limit).
    //    Path: {user_id}/{document_id}/{file name}
    setUploading(true);
    const documentId = crypto.randomUUID();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `${userId}/${documentId}/${safeName}`;

    const { error: uploadError } = await supabase.storage
      .from("documents")
      .upload(storagePath, file, { contentType });
    setUploading(false);
    if (uploadError) return setError(`Upload failed: ${uploadError.message}`);

    // 3. Show it as "processing" right away, then ask the server to process it.
    //    Same name as an existing document = next version (the server decides the real number).
    const sameName = documents.filter((doc) => doc.name === file.name);
    const nextVersion = Math.max(0, ...sameName.map((doc) => doc.version)) + 1;
    setDocuments((docs) => [
      {
        id: documentId,
        name: file.name,
        version: nextVersion,
        status: "processing",
        page_count: null,
        created_at: new Date().toISOString(),
      },
      ...docs,
    ]);

    try {
      await apiFetch(`/documents/${documentId}/process`, {
        method: "POST",
        body: JSON.stringify({ name: file.name, storagePath }),
      });
    } catch (err) {
      setError((err as Error).message);
    }
    await loadDocuments();
  }

  // Deletes the document, all its versions, its chunks, and its files.
  async function handleDelete(doc: DocumentRow) {
    if (!window.confirm(`Delete "${doc.name}" and all its versions? This cannot be undone.`)) return;
    setError(null);
    setDeletingId(doc.id);
    try {
      await apiFetch(`/documents/${doc.id}`, { method: "DELETE" });
    } catch (err) {
      setError((err as Error).message);
    }
    setDeletingId(null);
    await loadDocuments();
  }

  return (
    <section className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">Documents</h2>
        <div className="flex items-center gap-1">
          {/* The file input is visually hidden but stays focusable, so the label works with the keyboard. */}
          <label
            className={`cursor-pointer rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-dark has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${
              uploading ? "pointer-events-none opacity-50" : ""
            }`}
          >
            {uploading ? "Uploading…" : "Upload"}
            <input
              type="file"
              accept=".pdf,.txt,.md,.csv,.json"
              className="sr-only"
              onChange={handleFileChange}
              disabled={uploading}
            />
          </label>
          <button
            onClick={onClose}
            aria-label="Close documents"
            className="rounded-md p-1.5 text-ink-muted hover:bg-zinc-100 hover:text-ink"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
      <p className="text-xs text-ink-muted">PDF, TXT, MD, CSV or JSON, up to 20 MB.</p>

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {documents.length === 0 && !error && <p className="text-sm text-ink-muted">No documents yet.</p>}

      <ul className="space-y-2">
        {documents.map((doc) => (
          <li key={doc.id} className="rounded-lg border border-zinc-200 bg-white p-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <p className="truncate font-medium text-ink" title={doc.name}>
                {doc.name}
              </p>
              <button
                onClick={() => handleDelete(doc)}
                disabled={deletingId === doc.id || doc.status === "processing"}
                aria-label={`${deletingId === doc.id ? "Deleting" : "Delete"} ${doc.name}`}
                className="shrink-0 rounded px-1 text-xs text-ink-muted hover:text-red-700 disabled:opacity-40"
              >
                {deletingId === doc.id ? "Deleting…" : "Delete"}
              </button>
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-ink-muted">
              <span className={`rounded-full border px-2 py-0.5 font-medium ${STATUS_STYLES[doc.status]}`}>
                {doc.status}
              </span>
              <span>v{doc.version}</span>
              {doc.page_count !== null && <span>{doc.page_count} pages</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
