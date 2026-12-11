import { Router } from "express";
import { supabaseAdmin } from "../supabase";

export const documentsRouter = Router();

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
