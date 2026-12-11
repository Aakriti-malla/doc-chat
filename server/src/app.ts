import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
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

// Every route below this line requires a valid Supabase access token.
app.use(requireAuth);
app.use("/documents", documentsRouter);
app.use("/chat", chatRouter);

// Last resort: any unhandled error becomes a JSON 500 instead of an HTML page.
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
};
app.use(errorHandler);

export default app;
