"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function NewCaptureItem() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    const json = await res.json();
    if (!res.ok) {
      setBusy(false);
      return setError(json.error ?? "Could not create item");
    }
    router.push(`/capture/${json.id}`);
  }

  return (
    <div className="card space-y-3">
      <h2 className="font-semibold">New item</h2>
      <input
        className="input"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Quick name (optional), e.g. Blue Levi's jacket"
      />
      <button className="btn-primary w-full py-3 text-base" onClick={create} disabled={busy}>
        {busy ? "Creating…" : "📷 Start new item"}
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
