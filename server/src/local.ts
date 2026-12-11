// Local entry point. Loads .env first, then starts the server.
// Not used on Vercel: Vercel detects src/app.ts (default-exported app) and runs it as a function.
// This file is deliberately NOT named index.ts/server.ts so Vercel cannot pick it by mistake.
import "dotenv/config";
import app from "./app.js";

const port = Number(process.env.PORT) || 4000;

app.listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`);
});
