import type { NextFunction, Request, Response } from "express";
import { supabaseAdmin } from "../supabase.js";

// Adds `req.userId` to Express's Request type.
declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

// Checks the "Authorization: Bearer <supabase access token>" header.
// Supabase verifies the token; if it is valid we store the user's id on the request.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;

  if (!token) {
    res.status(401).json({ error: "Missing access token" });
    return;
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token);

  if (error || !data.user) {
    res.status(401).json({ error: "Invalid or expired access token" });
    return;
  }

  req.userId = data.user.id;
  next();
}
