// Local entry point. Loads .env first, then starts the server.
// (On Vercel, app.ts is used directly as a serverless function; see Phase 7.)
import "dotenv/config";
import app from "./app";

const port = Number(process.env.PORT) || 4000;

app.listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`);
});
