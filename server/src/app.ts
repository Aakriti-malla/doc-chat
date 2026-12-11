import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import { HttpError } from "./errors.js";
import { requireAuth } from "./middleware/requireAuth.js";
import { chatRouter } from "./routes/chat.js";
import { documentsRouter } from "./routes/documents.js";

const app = express();

// Only the frontend origin(s) listed in CORS_ORIGIN may call this API.
const allowedOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, "")); // browsers send origins without a trailing slash

app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// These routes require a valid Supabase access token.
app.use("/documents", requireAuth, documentsRouter);
app.use("/chat", requireAuth, chatRouter);

// Any other path: JSON 404 (not Express's default HTML page).
app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Central error handler. Sends { error } with the right status; details are logged here only.
// - HttpError: our own errors with a user-safe message.
// - err.status 4xx: request errors from Express itself, e.g. malformed JSON (400) or body too large (413).
// - anything else: 500 with a generic message.
const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  const status =
    err instanceof HttpError
      ? err.status
      : typeof err?.status === "number" && err.status >= 400 && err.status < 500
        ? err.status
        : 500;

  console.error(`[error] ${req.method} ${req.originalUrl} -> ${status}`, err);

  // If a response was already started, let Express close the connection.
  if (res.headersSent) return next(err);

  const message =
    err instanceof HttpError
      ? err.message
      : status === 413
        ? "The request is too large."
        : status < 500
          ? "The request was invalid."
          : "Something went wrong on our side. Please try again.";

  res.status(status).json({ error: message });
};
app.use(errorHandler);

export default app;
