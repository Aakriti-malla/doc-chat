import { Router } from "express";
import { generateAnswer, NOT_FOUND_MESSAGE } from "../rag/answer.js";
import { retrieveChunks } from "../rag/retrieve.js";

export const chatRouter = Router();

const MAX_QUESTION_CHARS = 1000;

// POST /chat  body: { question }  ->  { answer, citations[] }
// Single-turn: no chat history is sent to the model.
chatRouter.post("/", async (req, res) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";

  if (!question || question.length > MAX_QUESTION_CHARS) {
    res.status(400).json({ error: `Ask a question of 1-${MAX_QUESTION_CHARS} characters.` });
    return;
  }

  try {
    const chunks = await retrieveChunks(req.userId!, question);

    // Nothing relevant enough: answer "not found" without calling the LLM.
    if (chunks.length === 0) {
      console.log("[chat] no chunks above threshold; skipped LLM call");
      res.json({ answer: NOT_FOUND_MESSAGE, citations: [] });
      return;
    }

    res.json(await generateAnswer(question, chunks));
  } catch (err) {
    console.error("[chat] failed:", err instanceof Error ? err.message : err);
    res.status(502).json({ error: "The AI service is busy or unavailable. Please try again." });
  }
});
