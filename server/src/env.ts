// Reads required environment variables once and fails fast with a clear message.
function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable: ${name} (see server/.env.example)`);
  }
  return value;
}

export const env = {
  SUPABASE_URL: required("SUPABASE_URL"),
  SUPABASE_SERVICE_ROLE_KEY: required("SUPABASE_SERVICE_ROLE_KEY"),
  GEMINI_API_KEY: required("GEMINI_API_KEY"),
};
