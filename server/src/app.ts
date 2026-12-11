import express from "express";
import cors from "cors";
import { requireAuth } from "./middleware/requireAuth";
import { documentsRouter } from "./routes/documents";

const app = express();

// Only the frontend origin(s) listed in CORS_ORIGIN may call this API.
const allowedOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim());

app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// Every route below this line requires a valid Supabase access token.
app.use(requireAuth);
app.use("/documents", documentsRouter);

export default app;
