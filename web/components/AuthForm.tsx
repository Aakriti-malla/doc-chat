"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { AuthError } from "@supabase/supabase-js";
import { Spinner } from "@/components/Spinner";
import { supabase } from "@/lib/supabase";

type Props = { mode: "login" | "signup" };
type Field = "email" | "password";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_SIGNUP_PASSWORD = 6; // Supabase's default minimum

// Turns a Supabase auth error into one plain-English sentence. Raw errors are never shown.
function friendlyAuthError(error: AuthError | null, fallback: unknown): string {
  switch (error?.code) {
    case "invalid_credentials":
      return "Email or password is incorrect.";
    case "user_already_exists":
    case "email_exists":
      return "An account with this email already exists. Try logging in instead.";
    case "email_not_confirmed":
      return "Please confirm your email address first, then log in.";
    case "email_address_invalid":
      return "This email address can't be used. Please try a different one.";
    case "weak_password":
      return "That password is too weak. Please choose a longer one.";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "Too many attempts. Please wait a few minutes and try again.";
  }
  // No response from Supabase at all (offline, DNS, blocked request).
  if (error?.name === "AuthRetryableFetchError" || fallback instanceof TypeError) {
    return "We couldn't reach the server. Check your connection and try again.";
  }
  return "Something went wrong. Please try again.";
}

// Shared email + password form for /login and /signup.
export function AuthForm({ mode }: Props) {
  const router = useRouter();
  const isLogin = mode === "login";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState<Record<Field, boolean>>({ email: false, password: false });
  const [formError, setFormError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Field validation. Errors are only shown once a field has been blurred or the form submitted.
  const errors: Record<Field, string | null> = {
    email: !email.trim()
      ? "Enter your email address."
      : !EMAIL_RE.test(email.trim())
        ? "Enter a valid email address, like name@example.com."
        : null,
    password: !password
      ? "Enter your password."
      : !isLogin && password.length < MIN_SIGNUP_PASSWORD
        ? `Use at least ${MIN_SIGNUP_PASSWORD} characters.`
        : null,
  };
  const visibleError = (field: Field) => (touched[field] ? errors[field] : null);

  // Submit is enabled once the email looks valid and a password is entered.
  const canSubmit = EMAIL_RE.test(email.trim()) && password.length > 0 && !loading;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched({ email: true, password: true });
    setFormError(null);
    setMessage(null);
    if (errors.email || errors.password) return;

    setLoading(true);
    try {
      const credentials = { email: email.trim(), password };

      if (isLogin) {
        const { error } = await supabase.auth.signInWithPassword(credentials);
        if (error) return setFormError(friendlyAuthError(error, null));
        router.replace("/");
        return;
      }

      const { data, error } = await supabase.auth.signUp(credentials);
      if (error) return setFormError(friendlyAuthError(error, null));

      // If "Confirm email" is on in Supabase, there is no session until the user clicks the email link.
      if (data.session) router.replace("/");
      else setMessage("Check your email to confirm your account, then log in.");
    } catch (err) {
      setFormError(friendlyAuthError(null, err));
    } finally {
      setLoading(false);
    }
  }

  const inputClass = (field: Field) =>
    `w-full rounded-md border px-3 py-2 text-zinc-900 outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/30 ${
      visibleError(field) ? "border-red-600" : "border-zinc-300 focus:border-zinc-500"
    }`;

  return (
    <main className="flex flex-1 items-center justify-center px-4">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="w-full max-w-sm space-y-4 rounded-lg border border-zinc-200 bg-white p-6 shadow-sm"
      >
        <h1 className="text-xl font-semibold text-zinc-900">
          {isLogin ? "Log in" : "Create an account"}
        </h1>

        <div className="space-y-1">
          <label htmlFor="email" className="block text-sm text-zinc-700">
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, email: true }))}
            aria-invalid={visibleError("email") ? true : undefined}
            aria-describedby={visibleError("email") ? "email-error" : undefined}
            className={inputClass("email")}
          />
          {visibleError("email") && (
            <p id="email-error" className="text-sm text-red-700">
              {visibleError("email")}
            </p>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor="password" className="block text-sm text-zinc-700">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete={isLogin ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, password: true }))}
              aria-invalid={visibleError("password") ? true : undefined}
              aria-describedby={visibleError("password") ? "password-error" : undefined}
              className={`${inputClass("password")} pr-11`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((show) => !show)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-zinc-500 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-zinc-900"
            >
              {showPassword ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>
          {visibleError("password") && (
            <p id="password-error" className="text-sm text-red-700">
              {visibleError("password")}
            </p>
          )}
        </div>

        {formError && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {formError}
          </p>
        )}
        {message && (
          <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
            {message}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-zinc-900 px-3 py-2 text-white hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading && <Spinner />}
          {loading ? (isLogin ? "Logging in…" : "Creating account…") : isLogin ? "Log in" : "Sign up"}
        </button>

        <p className="text-center text-sm text-zinc-600">
          {isLogin ? "No account? " : "Already have an account? "}
          <Link href={isLogin ? "/signup" : "/login"} className="font-medium text-zinc-900 underline">
            {isLogin ? "Sign up" : "Log in"}
          </Link>
        </p>
      </form>
    </main>
  );
}

function EyeIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a10.6 10.6 0 0 0 5.4-1.5" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  );
}
