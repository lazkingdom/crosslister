"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Row = { itemId: string; title: string; price: number; quantity: number; image?: string; url?: string; imported: boolean };
type Result = { ok: boolean; title: string; itemId?: string; error?: string; photoErrors?: number };

export function EbayImporter() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [results, setResults] = useState<Result[]>([]);

  async function load() {
    setError(null);
    try {
      const res = await fetch("/api/ebay/import", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setRows(json.listings);
      setSelected(new Set((json.listings as Row[]).filter((r) => !r.imported).map((r) => r.itemId)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load your eBay listings");
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function run() {
    const ids = rows!.filter((r) => selected.has(r.itemId)).map((r) => r.itemId);
    setRunning(true);
    setDone(0);
    setResults([]);
    // One at a time: each listing copies its photos, and this shows progress as it goes.
    for (const id of ids) {
      const row = rows!.find((r) => r.itemId === id)!;
      try {
        const res = await fetch("/api/ebay/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemId: id }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        setResults((r) => [...r, { ok: true, title: row.title, itemId: json.itemId, photoErrors: json.photoErrors }]);
        setRows((rs) => rs!.map((r) => (r.itemId === id ? { ...r, imported: true } : r)));
        setSelected((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
      } catch (e) {
        setResults((r) => [...r, { ok: false, title: row.title, error: e instanceof Error ? e.message : "failed" }]);
      }
      setDone((d) => d + 1);
    }
    setRunning(false);
  }

  if (error) {
    return (
      <div className="card space-y-2 text-sm">
        <p className="text-red-600">{error}</p>
        <button className="btn-secondary" onClick={load}>Try again</button>
      </div>
    );
  }
  if (!rows) return <div className="card text-sm text-stone-500">Loading your eBay listings…</div>;
  if (!rows.length) return <div className="card text-sm">You have no active eBay listings.</div>;

  const todo = rows.filter((r) => !r.imported);
  const count = selected.size;
  const failed = results.filter((r) => !r.ok);

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-3">
        <div className="text-sm">
          <b>{rows.length}</b> active on eBay · <b>{rows.length - todo.length}</b> already in Crosslister · <b>{todo.length}</b> new
        </div>
        <div className="ml-auto flex gap-2">
          {todo.length > 0 && !running && (
            <button
              className="btn-secondary"
              onClick={() => setSelected(count === todo.length ? new Set() : new Set(todo.map((r) => r.itemId)))}
            >
              {count === todo.length ? "Select none" : "Select all new"}
            </button>
          )}
          <button className="btn-primary" onClick={run} disabled={running || count === 0}>
            {running ? `Importing… ${done} done` : `Import ${count} listing${count === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>

      {results.length > 0 && !running && (
        <div className={`rounded-lg p-3 text-sm ${failed.length ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
          Imported {results.length - failed.length} of {results.length}.{" "}
          <Link className="underline" href="/inventory">Go to inventory</Link>
          {results.some((r) => r.photoErrors) && <div>Some photos couldn&apos;t be copied; add them on the item page.</div>}
          {failed.map((f) => (
            <div key={f.title}>✗ {f.title}: {f.error}</div>
          ))}
        </div>
      )}

      <div className="divide-y divide-stone-100 overflow-hidden rounded-xl border border-stone-200 bg-surface">
        {rows.map((r) => (
          <label key={r.itemId} className={`flex items-center gap-3 px-4 py-2 text-sm ${r.imported ? "opacity-60" : ""}`}>
            <input
              type="checkbox"
              disabled={r.imported || running}
              checked={selected.has(r.itemId)}
              onChange={(e) =>
                setSelected((s) => {
                  const n = new Set(s);
                  if (e.target.checked) n.add(r.itemId);
                  else n.delete(r.itemId);
                  return n;
                })
              }
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {r.image ? <img src={r.image} alt="" className="h-12 w-12 rounded object-cover" /> : <div className="h-12 w-12 rounded bg-stone-100" />}
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{r.title}</div>
              <div className="text-xs text-stone-500">
                ${r.price.toFixed(2)} · qty {r.quantity} · #{r.itemId}
              </div>
            </div>
            {r.imported && <span className="text-xs text-emerald-700">In Crosslister ✓</span>}
          </label>
        ))}
      </div>
    </div>
  );
}
