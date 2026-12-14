"use client";

import { useActionState } from "react";
import { joinTeam, type AuthState } from "@/app/(auth)/actions";

export function JoinForm({ token, team }: { token: string; team: string }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(joinTeam, {});
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <form action={action} className="card w-full max-w-sm space-y-4">
        <input type="hidden" name="invite" value={token} />
        <div>
          <h1 className="text-2xl font-semibold">Join {team} on Crosslister</h1>
          <p className="text-sm text-stone-500">Create your own login. You&apos;ll share the same inventory.</p>
        </div>
        <div>
          <label className="label" htmlFor="name">Your name</label>
          <input className="input" id="name" name="name" autoComplete="name" />
        </div>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input className="input" id="password" name="password" type="password" required minLength={8} autoComplete="new-password" />
        </div>
        {state.error && <p className="text-sm text-red-600">{state.error}</p>}
        <button className="btn-primary w-full" disabled={pending}>{pending ? "Please wait…" : "Join team"}</button>
      </form>
    </div>
  );
}
