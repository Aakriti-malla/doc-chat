import { Router, type Response } from "express";
import { isQuotaExhausted } from "../gemini.js";
import { NOT_FOUND_MESSAGE, streamAnswer } from "../rag/answer.js";
import { retrieveChunks } from "../rag/retrieve.js";

export const chatRouter = Router();

const MAX_QUESTION_CHARS = 1000;
const BUSY_MESSAGE = "The AI service is busy or unavailable. Please try again.";
const QUOTA_MESSAGE = "The AI service's free daily limit has been reached. Please try again later.";
const friendlyAiError = (err: unknown) => (isQuotaExhausted(err) ? QUOTA_MESSAGE : BUSY_MESSAGE);

// Writes one Server-Sent Event. Without a name it's a plain "message" event (used for tokens).
function sendEvent(res: Response, event: string | null, data: unknown) {
  if (event) res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

// POST /chat  body: { question, concise? }  ->  Server-Sent Events stream:
//   data: {"text":"..."}              (repeated: answer tokens as they arrive)
//   event: citations  data: [...]     (the sources the answer cites)
//   event: done       data: {"answer":"..."}   (final, cleaned-up answer text)
//   event: error      data: {"error":"..."}    (only if something fails mid-stream)
// Single-turn: no chat history is sent to the model.
chatRouter.post("/", async (req, res) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  const concise = req.body?.concise === true;

  if (!question || question.length > MAX_QUESTION_CHARS) {
    res.status(400).json({ error: `Ask a question of 1-${MAX_QUESTION_CHARS} characters.` });
    return;
  }

  // Retrieval happens before the stream starts, so failures here are still normal JSON errors.
  let chunks;
  try {
    chunks = await retrieveChunks(req.userId!, question);
  } catch (err) {
    console.error("[chat] retrieval failed:", err instanceof Error ? err.message : err);
    res.status(isQuotaExhausted(err) ? 429 : 502).json({ error: friendlyAiError(err) });
    return;
  }

  // Start the event stream.
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no"); // ask proxies not to buffer the stream
  res.flushHeaders();

  // Nothing relevant enough: answer "not found" without calling the LLM.
  if (chunks.length === 0) {
    console.log("[chat] no chunks above threshold; skipped LLM call");
    sendEvent(res, null, { text: NOT_FOUND_MESSAGE });
    sendEvent(res, "citations", []);
    sendEvent(res, "done", { answer: NOT_FOUND_MESSAGE });
    res.end();
    return;
  }

  // If the browser goes away (tab closed, "Regenerate" clicked), stop the Gemini request.
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const { answer, citations } = await streamAnswer(question, chunks, {
      concise,
      onToken: (text) => sendEvent(res, null, { text }),
      signal: controller.signal,
    });
    sendEvent(res, "citations", citations);
    sendEvent(res, "done", { answer });
  } catch (err) {
    if (controller.signal.aborted) {
      console.log("[chat] client disconnected; stopped generating");
    } else {
      console.error("[chat] generation failed:", err instanceof Error ? err.message : err);
      sendEvent(res, "error", { error: friendlyAiError(err) });
    }
  }
  res.end();
});
