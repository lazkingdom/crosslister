"use client";

import { useActionState } from "react";
import { generateExtensionTokenAction, type TokenState } from "@/app/(app)/actions";

export function TokenGenerator({ hasToken }: { hasToken: boolean }) {
  const [state, action, pending] = useActionState<TokenState>(generateExtensionTokenAction, {});
  return (
    <div className="space-y-2">
      <form action={action}>
        <button className="btn-secondary" disabled={pending}>
          {hasToken || state.token ? "Generate a new token" : "Generate extension token"}
        </button>
      </form>
      {state.token && (
        <div className="rounded-lg bg-amber-50 p-3 text-sm">
          <p className="mb-1 font-medium text-amber-900">Copy this into the extension now. It won&apos;t be shown again.</p>
          <code className="block select-all break-all rounded bg-surface p-2 font-mono text-xs">{state.token}</code>
        </div>
      )}
      {hasToken && !state.token && (
        <p className="text-xs text-stone-500">A token already exists. Generating a new one disconnects the old one.</p>
      )}
    </div>
  );
}
