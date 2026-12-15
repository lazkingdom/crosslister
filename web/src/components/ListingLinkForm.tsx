"use client";

import { useActionState, useState } from "react";
import { saveListingLinkAction, type LinkState } from "@/app/(app)/actions";

/** "I already listed it" box: paste the listing's link to mark it as listed. */
export function ListingLinkForm({ listingId, siteName, open: startOpen }: { listingId: string; siteName: string; open?: boolean }) {
  const [state, action, pending] = useActionState<LinkState, FormData>(saveListingLinkAction, {});
  const [open, setOpen] = useState(!!startOpen);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-emerald-700 hover:underline">
        Paste link
      </button>
    );
  }
  return (
    <form action={action} className="w-full space-y-1">
      <input type="hidden" name="listingId" value={listingId} />
      <label className="text-xs text-stone-500">Already listed it? Paste the {siteName} listing link here:</label>
      <div className="flex gap-2">
        <input name="url" className="input flex-1 text-sm" placeholder={`https://… ${siteName} listing link`} required />
        <button className="btn-primary text-sm" disabled={pending}>{pending ? "Saving…" : "Save link"}</button>
      </div>
      {state.error && <p className="text-xs text-red-600">{state.error}</p>}
    </form>
  );
}
