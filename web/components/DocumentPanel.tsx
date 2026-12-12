"use client";

import { useCallback, useEffect, useState, type ChangeEvent, type DragEvent } from "react";
import { ArrowUp, FileText, Trash2 } from "lucide-react";
import { CloseIcon } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { apiFetch } from "@/lib/api";
import { supabase } from "@/lib/supabase";

export type DocumentRow = {
  id: string;
  name: string;
  version: number;
  status: "processing" | "ready" | "failed";
  page_count: number | null;
  size_bytes: number | null;
  chunk_count: number | null;
  created_at: string;
};

const MAX_BYTES = 20 * 1024 * 1024; // 20 MB, same as the Storage bucket limit
const CONTENT_TYPES: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const ACCEPT = Object.keys(CONTENT_TYPES)
  .map((ext) => `.${ext}`)
  .join(",");

async function fetchDocuments() {
  const data = await apiFetch<{ documents: DocumentRow[] }>("/documents");
  return data.documents;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Returns an error message, or null if the file can be uploaded.
function checkFile(file: File) {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!CONTENT_TYPES[extension]) return "Only TXT, MD, CSV, JSON, HTML, PDF and DOCX files are supported.";
  if (file.size > MAX_BYTES) return "Files must be 20 MB or smaller.";
  return null;
}

// Knowledge-base drawer: stats, an upload card, and the list of indexed documents.
export function DocumentPanel({ userId, onClose }: { userId: string; onClose: () => void }) {
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadDocuments = useCallback(
    () =>
      fetchDocuments()
        .then(setDocuments)
        .catch((err: Error) => setListError(err.message)),
    [],
  );

  useEffect(() => {
    fetchDocuments()
      .then(setDocuments)
      .catch((err: Error) => setListError(err.message));
  }, []);

  // While anything is processing, refresh the list every 3 seconds.
  const anyProcessing = documents.some((doc) => doc.status === "processing");
  useEffect(() => {
    if (!anyProcessing) return;
    const timer = setInterval(loadDocuments, 3000);
    return () => clearInterval(timer);
  }, [anyProcessing, loadDocuments]);

  const chunkTotal = documents.reduce(
    (sum, doc) => sum + (doc.status === "ready" ? (doc.chunk_count ?? 0) : 0),
    0,
  );

  // Picking a file (browse or drop) only selects it; "Upload and index" sends it.
  function pickFile(file: File | undefined) {
    if (!file) return;
    const problem = checkFile(file);
    setUploadError(problem);
    setPicked(problem ? null : file);
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    pickFile(e.target.files?.[0]);
    e.target.value = ""; // allow choosing the same file again later
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragOver(false);
    if (!uploading) pickFile(e.dataTransfer.files[0]);
  }

  async function handleUpload() {
    const file = picked;
    if (!file || uploading) return;
    setUploadError(null);
    const extension = file.name.split(".").pop()!.toLowerCase();

    // 1. Upload straight to Supabase Storage (avoids Vercel's 4.5 MB request limit).
    //    Path: {user_id}/{document_id}/{file name}
    setUploading(true);
    const documentId = crypto.randomUUID();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `${userId}/${documentId}/${safeName}`;

    const { error: storageError } = await supabase.storage
      .from("documents")
      .upload(storagePath, file, { contentType: CONTENT_TYPES[extension] });
    if (storageError) {
      setUploading(false);
      return setUploadError(`Upload failed: ${storageError.message}`);
    }

    // 2. Show it as "processing" right away, then ask the server to chunk and index it.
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
        size_bytes: file.size,
        chunk_count: null,
        created_at: new Date().toISOString(),
      },
      ...docs,
    ]);
    setPicked(null);

    try {
      await apiFetch(`/documents/${documentId}/process`, {
        method: "POST",
        body: JSON.stringify({ name: file.name, storagePath }),
      });
    } catch (err) {
      setUploadError((err as Error).message);
    }
    setUploading(false);
    await loadDocuments();
  }

  // Deletes the document, all its versions, its chunks, and its files.
  async function handleDelete(doc: DocumentRow) {
    if (!window.confirm(`Delete ${doc.name}? This can't be undone.`)) return;
    setListError(null);
    setDeletingId(doc.id);
    try {
      await apiFetch(`/documents/${doc.id}`, { method: "DELETE" });
      setDocuments((docs) => docs.filter((d) => d.name !== doc.name));
    } catch (err) {
      setListError((err as Error).message);
    }
    setDeletingId(null);
    await loadDocuments();
  }

  return (
    <section className="flex h-full flex-col gap-4 bg-page p-4">
      {/* On phones the drawer covers the chat, so it needs its own close button. */}
      <div className="-mb-2 flex justify-end md:hidden">
        <button
          onClick={onClose}
          aria-label="Close documents"
          className="rounded-md p-1.5 text-ink-muted hover:bg-zinc-200 hover:text-ink"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>

      {/* 1. Stats */}
      <dl className="grid shrink-0 grid-cols-2 gap-3">
        <Stat label="Documents" value={documents.length} />
        <Stat label="Indexed chunks" value={chunkTotal} />
      </dl>

      {/* 2. Add knowledge */}
      <div className="shrink-0 rounded-2xl bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-ink">Add knowledge</h2>
          <span className="text-xs text-gray-500">20 MB max</span>
        </div>

        {/* The file input is visually hidden but focusable; the dashed label is the click and drop target. */}
        <label
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors has-[:focus-visible]:border-brand has-[:focus-visible]:bg-indigo-50/50 ${
            dragOver ? "border-brand bg-indigo-50/50" : "border-gray-300 hover:border-brand"
          } ${uploading ? "pointer-events-none opacity-60" : "cursor-pointer"}`}
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-brand">
            <ArrowUp size={20} aria-hidden="true" />
          </span>
          {picked ? (
            <span className="w-full min-w-0">
              <span className="block truncate text-sm font-semibold text-ink" title={picked.name}>
                {picked.name}
              </span>
              <span className="block text-xs text-gray-500">{formatBytes(picked.size)}</span>
            </span>
          ) : (
            <span>
              <span className="block text-sm font-semibold text-ink">Choose a document</span>
              <span className="block text-xs text-gray-500">TXT, MD, CSV, JSON, HTML, PDF or DOCX</span>
            </span>
          )}
          <input
            type="file"
            accept={ACCEPT}
            className="sr-only"
            onChange={handleFileChange}
            disabled={uploading}
          />
        </label>

        {uploadError && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {uploadError}
          </p>
        )}
        <p className="mt-2 text-xs text-gray-500">Your document is split into chunks and indexed for search.</p>

        <button
          onClick={handleUpload}
          disabled={!picked || uploading}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-bold text-white shadow-md shadow-brand/20 hover:bg-brand-dark disabled:opacity-50 disabled:hover:bg-brand"
        >
          {uploading && <Spinner />}
          {uploading ? "Indexing…" : "Upload and index"}
        </button>
      </div>

      {/* 3. Knowledge base (scrolls on its own; the cards above stay put) */}
      <div className="flex min-h-40 flex-1 flex-col">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Knowledge base</h2>
          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-brand">
            {documents.length}
          </span>
        </div>

        {listError && (
          <p role="alert" className="mb-2 text-sm text-red-700">
            {listError}
          </p>
        )}

        <ul className="-mx-1 min-h-40 flex-1 space-y-2 overflow-y-auto px-1 pb-1">
          {documents.length === 0 && !listError && (
            <li className="rounded-xl bg-white p-3 text-sm text-gray-500">No documents yet.</li>
          )}
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 rounded-xl bg-white p-3 shadow-sm">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-brand">
                <FileText size={18} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink" title={doc.name}>
                  {doc.name}
                </p>
                <p className="flex items-center gap-2 text-xs text-gray-500">
                  <span className="truncate">{documentDetails(doc)}</span>
                  {doc.status === "processing" && (
                    <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 font-medium text-gray-600 motion-safe:animate-pulse">
                      Processing
                    </span>
                  )}
                  {doc.status === "failed" && (
                    <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-700">
                      Failed
                    </span>
                  )}
                </p>
              </div>
              <button
                onClick={() => handleDelete(doc)}
                disabled={deletingId === doc.id || doc.status === "processing"}
                aria-label={`Delete ${doc.name}`}
                className="shrink-0 rounded-lg p-2 text-gray-500 hover:bg-indigo-50 hover:text-brand focus-visible:bg-indigo-50 focus-visible:text-brand disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-gray-500"
              >
                {deletingId === doc.id ? <Spinner className="h-[18px] w-[18px]" /> : <Trash2 size={18} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col-reverse rounded-xl bg-white p-3 shadow-sm">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="text-2xl font-bold text-ink">{value}</dd>
    </div>
  );
}

// "{size} · {n} chunks", leaving out parts we don't know yet (e.g. chunks while processing).
function documentDetails(doc: DocumentRow) {
  const parts: string[] = [];
  if (doc.size_bytes !== null) parts.push(formatBytes(doc.size_bytes));
  if (doc.chunk_count !== null) parts.push(`${doc.chunk_count} ${doc.chunk_count === 1 ? "chunk" : "chunks"}`);
  return parts.join(" · ");
}
