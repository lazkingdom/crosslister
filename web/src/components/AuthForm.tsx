"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { AuthState } from "@/app/(auth)/actions";

export function AuthForm({
  mode,
  action,
  next,
}: {
  mode: "login" | "signup";
  next?: string;
  action: (prev: AuthState, form: FormData) => Promise<AuthState>;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <form action={formAction} className="card w-full max-w-sm space-y-4">
        <input type="hidden" name="next" value={next ?? ""} />
        <div>
          <h1 className="text-2xl font-semibold">Crosslister</h1>
          <p className="text-sm text-stone-500">{mode === "login" ? "Sign in to your account" : "Create your account"}</p>
        </div>
        {mode === "signup" && (
          <div>
            <label className="label" htmlFor="name">Name</label>
            <input className="input" id="name" name="name" autoComplete="name" />
          </div>
        )}
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input
            className="input"
            id="password"
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
          />
        </div>
        {state.error && <p className="text-sm text-red-600">{state.error}</p>}
        <button className="btn-primary w-full" disabled={pending}>
          {pending ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
        </button>
        <p className="text-center text-sm text-stone-500">
          {mode === "login" ? (
            <>No account? <Link className="text-emerald-700 underline" href={next ? `/signup?next=${encodeURIComponent(next)}` : "/signup"}>Sign up</Link></>
          ) : (
            <>Have an account? <Link className="text-emerald-700 underline" href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}>Sign in</Link></>
          )}
        </p>
      </form>
    </div>
  );
}
