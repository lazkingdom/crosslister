"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { saveItem, type SaveState } from "@/app/(app)/actions";
import { CONDITIONS } from "@/lib/marketplaces";
import { prepareImage } from "@/lib/image-client";
import { EbayDetails } from "./EbayDetails";

type PhotoInfo = { file: string; version: number; enhanced: boolean; bgRemoved: boolean; pending: boolean; error: string | null };

export type ItemFormValues = {
  id?: string;
  sku?: string;
  title?: string;
  description?: string;
  brand?: string | null;
  category?: string | null;
  size?: string | null;
  color?: string | null;
  condition?: string;
  price?: string;
  cost?: string;
  quantity?: number;
  tags?: string;
  material?: string;
  style?: string;
  ebayCategoryId?: string;
  ebayCategoryName?: string;
  ebayAspects?: Record<string, string>;
  originalPrice?: string;
  weightLb?: string;
  weightOz?: string;
  lengthIn?: string;
  widthIn?: string;
  heightIn?: string;
  images?: string[];
  /** Server time when the photos above were read. */
  loadedAt?: number;
};

type Draft = {
  title: string;
  description: string;
  brand: string | null;
  category: string;
  size: string | null;
  color: string | null;
  condition: string;
  material: string | null;
  style: string | null;
  tags: string[];
  priceLowUsd: number;
  priceHighUsd: number;
  priceRecommendedUsd: number;
  pricingNote: string;
  flaws: string[];
};

export function ItemForm({ initial = {} }: { initial?: ItemFormValues }) {
  const [state, formAction, saving] = useActionState<SaveState, FormData>(saveItem, {});
  const [values, setValues] = useState<ItemFormValues>({ condition: "GOOD", quantity: 1, ...initial });
  const [images, setImages] = useState<string[]>(initial.images ?? []);
  const [uploading, setUploading] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNotes, setAiNotes] = useState("");
  const [aiInfo, setAiInfo] = useState<{ note: string; flaws: string[]; range: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Time of the last photo sync with the server; photos added after this (e.g. from the phone) are kept on save.
  const [syncedAt, setSyncedAt] = useState(() => initial.loadedAt ?? Date.now());
  const removed = useRef(new Set<string>());
  // What the server had at the last check, so photos deleted on the phone disappear here too.
  const lastServer = useRef<string[]>(initial.images ?? []);
  // Touch-up state per photo (version busts the browser cache after an edit).
  const [photoInfo, setPhotoInfo] = useState<Record<string, PhotoInfo>>({});
  const [editing, setEditing] = useState<string[]>([]);
  const [photoSettings, setPhotoSettings] = useState<{ autoEnhance: boolean; whiteBackground: string } | null>(null);
  const applyInfo = (list?: PhotoInfo[]) => list && setPhotoInfo(Object.fromEntries(list.map((p) => [p.file, p])));

  useEffect(() => {
    fetch("/api/photo-settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => s && setPhotoSettings(s))
      .catch(() => {});
  }, []);

  async function savePhotoSettings(change: Partial<{ autoEnhance: boolean; whiteBackground: string }>) {
    setPhotoSettings((s) => (s ? { ...s, ...change } : s));
    await fetch("/api/photo-settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }).catch(() => {});
  }

  async function touchUp(action: "enhance" | "background" | "undo", file?: string) {
    if (!values.id) {
      setMessage("Save the item first, then touch up its photos.");
      return;
    }
    // One photo per request, so "all" shows progress and no request runs too long.
    const names = file ? [file] : [...images];
    setEditing((e) => [...e, ...names]);
    const errors: string[] = [];
    for (const [k, name] of names.entries()) {
      if (action === "background") setMessage(`Removing background${names.length > 1 ? ` (photo ${k + 1} of ${names.length})` : ""}… about 10–20 seconds per photo.`);
      try {
        const res = await fetch(`/api/items/${values.id}/photos/edit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: name, action }),
        });
        const data = (await res.json()) as { photos?: PhotoInfo[]; error?: string };
        applyInfo(data.photos);
        if (data.error) errors.push(data.error);
      } catch {
        errors.push("Couldn't reach the server");
      }
      setEditing((e) => e.filter((n) => n !== name));
    }
    setMessage(errors.length ? `Couldn't touch up every photo: ${[...new Set(errors)].join("; ")}` : null);
  }


  // Show photos taken on the phone while this page is open.
  useEffect(() => {
    if (!values.id) return;
    const id = values.id;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/items/${id}/photos`, { cache: "no-store" });
        if (!res.ok) return;
        const { files, now, photos } = (await res.json()) as { files: string[]; now: number; photos?: PhotoInfo[] };
        applyInfo(photos);
        const gone = lastServer.current.filter((f) => !files.includes(f));
        // Order changed elsewhere (e.g. a new cover picked on the phone): follow it.
        const reordered = files.join() !== lastServer.current.filter((f) => files.includes(f)).concat(files.filter((f) => !lastServer.current.includes(f))).join();
        lastServer.current = files;
        setImages((imgs) => {
          const kept = imgs.filter((f) => !gone.includes(f));
          const fresh = files.filter((f) => !kept.includes(f) && !removed.current.has(f));
          const next = [...kept, ...fresh];
          if (reordered) {
            const onServer = files.filter((f) => next.includes(f));
            return [...onServer, ...next.filter((f) => !files.includes(f))];
          }
          return fresh.length || kept.length !== imgs.length ? next : imgs;
        });
        setSyncedAt(now);
      } catch {
        /* offline; try again next tick */
      }
    }, 4000);
    fetch(`/api/items/${id}/photos`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && applyInfo(d.photos))
      .catch(() => {});
    return () => clearInterval(timer);
  }, [values.id]);

  // Photos already on the server are deleted right away, so the phone app sees it too.
  async function removePhoto(name: string) {
    removed.current.add(name);
    setImages((imgs) => imgs.filter((x) => x !== name));
    if (!values.id || !lastServer.current.includes(name)) return;
    try {
      const res = await fetch(`/api/items/${values.id}/photos?file=${encodeURIComponent(name)}`, { method: "DELETE" });
      if (res.ok) lastServer.current = ((await res.json()) as { files: string[] }).files;
    } catch {
      /* it is still removed when the form is saved */
    }
  }

  // Picking a cover is saved right away, so the phone app shows it too.
  async function makeCover(name: string) {
    setImages((imgs) => [name, ...imgs.filter((x) => x !== name)]);
    if (!values.id || !lastServer.current.includes(name)) return;
    try {
      const res = await fetch(`/api/items/${values.id}/photos`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cover: name }),
      });
      if (res.ok) lastServer.current = ((await res.json()) as { files: string[] }).files;
    } catch {
      /* the new order is still saved with the form */
    }
  }

  const set = (key: keyof ItemFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setMessage(null);
    const body = new FormData();
    for (const f of Array.from(files)) body.append("files", await prepareImage(f));
    const res = await fetch("/api/uploads", { method: "POST", body });
    const json = await res.json();
    setUploading(false);
    if (!res.ok) return setMessage(json.error ?? "Upload failed");
    setImages((imgs) => [...imgs, ...json.files.map((f: { fileName: string }) => f.fileName)]);
  }

  async function runAI() {
    setAiBusy(true);
    setMessage(null);
    const res = await fetch("/api/ai/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileNames: images, notes: aiNotes }),
    });
    const json = await res.json();
    setAiBusy(false);
    if (!res.ok) return setMessage(json.error ?? "AI failed");
    const d: Draft = json.draft;
    setValues((v) => ({
      ...v,
      title: d.title,
      description: d.description,
      brand: d.brand ?? v.brand,
      category: d.category,
      size: d.size ?? v.size,
      color: d.color ?? v.color,
      condition: d.condition,
      material: d.material ?? v.material,
      style: d.style ?? v.style,
      tags: d.tags.join(", "),
      price: v.price || String(d.priceRecommendedUsd),
    }));
    setAiInfo({
      note: d.pricingNote,
      flaws: d.flaws,
      range: `$${d.priceLowUsd}–$${d.priceHighUsd} (suggested $${d.priceRecommendedUsd})`,
    });
  }

  const move = (i: number, dir: -1 | 1) =>
    setImages((imgs) => {
      const next = [...imgs];
      const j = i + dir;
      if (j < 0 || j >= next.length) return imgs;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  return (
    <form action={formAction} className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
      <input type="hidden" name="id" value={values.id ?? ""} />
      <input type="hidden" name="images" value={JSON.stringify(images)} />
      <input type="hidden" name="imagesSyncedAt" value={syncedAt} />

      <section className="card space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Photos</h2>
          <span className="text-xs text-stone-500">{images.length}/24 · first photo is the cover</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-stone-50 p-2 text-xs text-stone-600">
          <span className="font-medium text-stone-700">✨ Automatic touch-ups</span>
          {photoSettings && (
            <>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={photoSettings.autoEnhance} onChange={(e) => savePhotoSettings({ autoEnhance: e.target.checked })} />
                Enhance new photos
              </label>
              <label className="flex items-center gap-1">
                White background:
                <select
                  className="rounded border border-stone-300 bg-surface px-1 py-0.5"
                  value={photoSettings.whiteBackground}
                  onChange={(e) => savePhotoSettings({ whiteBackground: e.target.value })}
                >
                  <option value="OFF">Off</option>
                  <option value="COVER">Cover photo</option>
                  <option value="ALL">All photos</option>
                </select>
              </label>
            </>
          )}
          {values.id && images.length > 0 && (
            <span className="ml-auto flex gap-2">
              <button type="button" className="text-emerald-700 hover:underline disabled:opacity-50" disabled={editing.length > 0} onClick={() => touchUp("enhance")}>
                Enhance all
              </button>
              <button type="button" className="text-emerald-700 hover:underline disabled:opacity-50" disabled={editing.length > 0} onClick={() => touchUp("background")}>
                White background on all
              </button>
              {images.some((n) => photoInfo[n]?.enhanced || photoInfo[n]?.bgRemoved) && (
                <button type="button" className="text-stone-600 hover:underline disabled:opacity-50" disabled={editing.length > 0} onClick={() => touchUp("undo")}>
                  ↺ Original on all
                </button>
              )}
            </span>
          )}
        </div>
        <div
          className="grid grid-cols-3 gap-2"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            upload(e.dataTransfer.files);
          }}
        >
          {images.map((name, i) => (
            <div key={name} className="group relative aspect-square overflow-hidden rounded-lg border border-stone-200 bg-stone-100">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/uploads/${name}?v=${photoInfo[name]?.version ?? 0}`} alt="" className={`h-full w-full object-cover ${editing.includes(name) ? "opacity-40" : ""}`} />
              {(editing.includes(name) || photoInfo[name]?.pending) && (
                <span className="absolute inset-0 flex items-center justify-center text-xs font-medium text-stone-800">✨ Touching up…</span>
              )}
              {(photoInfo[name]?.enhanced || photoInfo[name]?.bgRemoved) && !editing.includes(name) && (
                <button
                  type="button"
                  onClick={() => touchUp("undo", name)}
                  className="absolute right-1 top-1 rounded bg-white/90 px-1 text-[10px] text-stone-700 shadow-sm hover:bg-white"
                  title="Touched up. Click to go back to the original photo."
                >
                  ↺ Original
                </button>
              )}
              {values.id && lastServer.current.includes(name) && !editing.includes(name) && (
                <div className="absolute inset-x-0 top-6 flex flex-col items-start gap-0.5 p-1 text-[10px] opacity-0 group-hover:opacity-100">
                  {!photoInfo[name]?.enhanced && (
                    <button type="button" className="rounded bg-black/60 px-1.5 text-white" onClick={() => touchUp("enhance", name)}>✨ Enhance</button>
                  )}
                  {!photoInfo[name]?.bgRemoved && (
                    <button type="button" className="rounded bg-black/60 px-1.5 text-white" onClick={() => touchUp("background", name)}>White background</button>
                  )}
                </div>
              )}
              {i === 0 ? (
                <span className="absolute left-1 top-1 rounded bg-emerald-700 px-1.5 text-[10px] font-medium text-white">★ Cover</span>
              ) : (
                <button
                  type="button"
                  onClick={() => makeCover(name)}
                  className="absolute left-1 top-1 rounded bg-black/60 px-1.5 text-[10px] text-white opacity-0 group-hover:opacity-100"
                >
                  Make cover
                </button>
              )}
              <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/50 p-1 text-xs text-white opacity-0 group-hover:opacity-100">
                <button type="button" onClick={() => move(i, -1)}>◀</button>
                <button
                  type="button"
                  onClick={() => removePhoto(name)}
                >
                  Remove
                </button>
                <button type="button" onClick={() => move(i, 1)}>▶</button>
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex aspect-square items-center justify-center rounded-lg border-2 border-dashed border-stone-300 text-sm text-stone-500 hover:border-emerald-600 hover:text-emerald-700"
          >
            {uploading ? "Uploading…" : "+ Add photos"}
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => upload(e.target.files)}
        />

        <div className="rounded-lg bg-emerald-50 p-4">
          <h3 className="font-medium text-emerald-900">✨ AI listing writer</h3>
          <p className="mb-2 text-sm text-emerald-900/70">Fills in title, description, details and a suggested price from your photos.</p>
          <textarea
            className="input mb-2"
            rows={2}
            placeholder="Optional notes: measurements, flaws, anything not visible in photos"
            value={aiNotes}
            onChange={(e) => setAiNotes(e.target.value)}
          />
          <button type="button" className="btn-primary w-full" onClick={runAI} disabled={aiBusy || images.length === 0}>
            {aiBusy ? "Writing listing…" : "Write listing with AI"}
          </button>
          {aiInfo && (
            <div className="mt-3 space-y-1 text-sm text-emerald-950">
              <p><strong>Price range:</strong> {aiInfo.range}</p>
              <p className="text-emerald-900/80">{aiInfo.note}</p>
              {aiInfo.flaws.length > 0 && (
                <p><strong>Double-check:</strong> {aiInfo.flaws.join("; ")}</p>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-semibold">Details</h2>
        <div>
          <label className="label">Title</label>
          <input className="input" name="title" required maxLength={120} value={values.title ?? ""} onChange={set("title")} />
          <p className="mt-1 text-xs text-stone-400">{(values.title ?? "").length}/80 (eBay, Poshmark and Mercari allow 80)</p>
        </div>
        <div>
          <label className="label">Description</label>
          <textarea className="input" name="description" rows={8} value={values.description ?? ""} onChange={set("description")} />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Brand" name="brand" value={values.brand} onChange={set("brand")} />
          <Field label="Size" name="size" value={values.size} onChange={set("size")} />
          <Field label="Color" name="color" value={values.color} onChange={set("color")} />
          <Field label="Material" name="material" value={values.material} onChange={set("material")} />
          <Field label="Style" name="style" value={values.style} onChange={set("style")} />
          <div>
            <label className="label">Condition</label>
            <select className="input" name="condition" value={values.condition} onChange={set("condition")}>
              {CONDITIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
        </div>
        <Field label="Category" name="category" value={values.category} onChange={set("category")} placeholder="Women > Tops > Blouses" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Price ($)" name="price" value={values.price} onChange={set("price")} inputMode="decimal" required />
          <Field label="Original price ($)" name="originalPrice" value={values.originalPrice} onChange={set("originalPrice")} inputMode="decimal" />
          <Field label="Your cost ($)" name="cost" value={values.cost} onChange={set("cost")} inputMode="decimal" />
          <Field label="Quantity" name="quantity" value={String(values.quantity ?? 1)} onChange={set("quantity")} inputMode="numeric" />
        </div>
        <Field label="Tags (comma separated)" name="tags" value={values.tags} onChange={set("tags")} />
        {!values.id && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="SKU (optional)" name="sku" value={values.sku} onChange={set("sku")} />
          </div>
        )}

        <div className="space-y-2 border-t border-stone-100 pt-4">
          <h3 className="font-medium">Package (for shipping)</h3>
          <p className="text-xs text-stone-500">
            Weight with packaging. eBay uses it for calculated shipping; Mercari and Poshmark shipping labels depend on it too.
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Field label="Weight (lb)" name="weightLb" value={values.weightLb} onChange={set("weightLb")} inputMode="decimal" placeholder="1" />
            <Field label="+ oz" name="weightOz" value={values.weightOz} onChange={set("weightOz")} inputMode="decimal" placeholder="8" />
            <Field label="Length (in)" name="lengthIn" value={values.lengthIn} onChange={set("lengthIn")} inputMode="decimal" />
            <Field label="Width (in)" name="widthIn" value={values.widthIn} onChange={set("widthIn")} inputMode="decimal" />
            <Field label="Height (in)" name="heightIn" value={values.heightIn} onChange={set("heightIn")} inputMode="decimal" />
          </div>
        </div>

        <EbayDetails
          initialCategoryId={values.ebayCategoryId}
          initialCategoryName={values.ebayCategoryName}
          initialAspects={initial.ebayAspects ?? {}}
          title={values.title ?? ""}
          brand={values.brand ?? ""}
          itemFields={{
            Brand: values.brand ?? "",
            Size: values.size ?? "",
            Color: values.color ?? "",
            Material: values.material ?? "",
            Style: values.style ?? "",
          }}
        />
        {(message || state.error) && <p className="text-sm text-red-600">{message ?? state.error}</p>}
        <div className="flex justify-end">
          <button className="btn-primary" disabled={saving || uploading}>{saving ? "Saving…" : "Save item"}</button>
        </div>
      </section>
    </form>
  );
}

function Field({
  label,
  value,
  ...props
}: { label: string; value?: string | null } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value">) {
  return (
    <div>
      <label className="label">{label}</label>
      <input className="input" value={value ?? ""} {...props} />
    </div>
  );
}
