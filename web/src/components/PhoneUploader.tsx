"use client";

import { useEffect, useRef, useState } from "react";
import { prepareImage } from "@/lib/image-client";

type Pending = { key: string; preview: string; state: "uploading" | "error"; error?: string };

export function PhoneUploader({ itemId, initial }: { itemId: string; initial: string[] }) {
  const [photos, setPhotos] = useState<string[]>(initial);
  const [deleting, setDeleting] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);

  // Stay in step with the computer: photos added or deleted there show up here within a few seconds.
  useEffect(() => {
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/items/${itemId}/photos`, { cache: "no-store" });
        if (res.ok) setPhotos(((await res.json()) as { files: string[] }).files);
      } catch {
        /* offline; try again next tick */
      }
    };
    const timer = setInterval(refresh, 4000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [itemId]);

  async function handle(files: FileList | null) {
    if (!files?.length) return;
    // Upload one at a time so a weak signal doesn't fail the whole batch.
    for (const original of Array.from(files)) {
      const key = `${Date.now()}-${Math.random()}`;
      const preview = URL.createObjectURL(original);
      setPending((p) => [...p, { key, preview, state: "uploading" }]);
      const file = await prepareImage(original);
      const body = new FormData();
      body.append("files", file);
      try {
        const res = await fetch(`/api/items/${itemId}/photos`, { method: "POST", body });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? "Upload failed");
        setPhotos((ph) => [...ph, ...json.files.filter((f: string) => !ph.includes(f))]);
        setPending((p) => p.filter((x) => x.key !== key));
        URL.revokeObjectURL(preview);
      } catch (e) {
        setPending((p) =>
          p.map((x) => (x.key === key ? { ...x, state: "error", error: e instanceof Error ? e.message : "Upload failed" } : x)),
        );
      }
    }
  }

  async function remove(name: string) {
    if (!confirm("Delete this photo?")) return;
    setDeleting((d) => [...d, name]);
    try {
      const res = await fetch(`/api/items/${itemId}/photos?file=${encodeURIComponent(name)}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Delete failed");
      setPhotos(json.files);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDeleting((d) => d.filter((x) => x !== name));
    }
  }

  async function makeCover(name: string) {
    setPhotos((ph) => [name, ...ph.filter((x) => x !== name)]);
    try {
      const res = await fetch(`/api/items/${itemId}/photos`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cover: name }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Couldn't change the cover");
      setPhotos(json.files);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Couldn't change the cover");
    }
  }

  const uploading = pending.some((p) => p.state === "uploading");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <button className="btn-primary py-5 text-base" onClick={() => camera.current?.click()}>📷 Take photo</button>
        <button className="btn-secondary py-5 text-base" onClick={() => library.current?.click()}>🖼️ From library</button>
      </div>
      {/* capture="environment" opens the back camera directly on phones */}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { handle(e.target.files); e.target.value = ""; }} />
      <input ref={library} type="file" accept="image/*" multiple hidden onChange={(e) => { handle(e.target.files); e.target.value = ""; }} />

      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">{photos.length} photo{photos.length === 1 ? "" : "s"}</span>
        {uploading && <span className="text-emerald-700">Uploading…</span>}
        {!uploading && photos.length > 0 && pending.length === 0 && <span className="text-emerald-700">All uploaded ✓</span>}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {photos.map((name, i) => (
          <div key={name} className="relative aspect-square overflow-hidden rounded-lg bg-stone-200">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/uploads/${name}`} alt="" className={`h-full w-full object-cover ${deleting.includes(name) ? "opacity-30" : ""}`} />
            <button
              type="button"
              aria-label="Delete photo"
              disabled={deleting.includes(name)}
              onClick={() => remove(name)}
              className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-base text-white"
            >
              ✕
            </button>
            {i === 0 ? (
              <span className="absolute left-1 top-1 rounded bg-emerald-700 px-1.5 py-0.5 text-[10px] font-medium text-white">★ Cover</span>
            ) : (
              <button
                type="button"
                onClick={() => makeCover(name)}
                className="absolute inset-x-1 bottom-1 rounded bg-black/60 py-1 text-[11px] text-white"
              >
                Make cover
              </button>
            )}
          </div>
        ))}
        {pending.map((p) => (
          <div key={p.key} className="relative aspect-square overflow-hidden rounded-lg bg-stone-200">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.preview} alt="" className="h-full w-full object-cover opacity-50" />
            <span className={`absolute inset-x-0 bottom-0 p-1 text-center text-[10px] text-white ${p.state === "error" ? "bg-red-600" : "bg-black/60"}`}>
              {p.state === "error" ? p.error : "Uploading…"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
