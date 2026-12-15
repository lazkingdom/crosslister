"use client";

import { useActionState, useState } from "react";
import { createInviteAction, type InviteState } from "@/app/(app)/actions";

export function InviteCreator() {
  const [state, action, pending] = useActionState<InviteState>(createInviteAction, {});
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <form action={action}>
        <button className="btn-primary" disabled={pending}>{pending ? "Creating…" : "+ Create invite link"}</button>
      </form>
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state.link && (
        <div className="space-y-2 rounded-lg bg-emerald-50 p-3 text-sm">
          <p className="font-medium text-emerald-900">Send this link to your teammate (text or email). It works once and expires in 7 days.</p>
          <code className="block select-all break-all rounded bg-surface p-2 font-mono text-xs">{state.link}</code>
          <button
            type="button"
            className="btn-secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(state.link!);
              setCopied(true);
            }}
          >
            {copied ? "Copied ✓" : "Copy link"}
          </button>
        </div>
      )}
    </div>
  );
}
