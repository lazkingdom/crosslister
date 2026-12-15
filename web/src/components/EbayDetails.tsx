"use client";

import { useCallback, useEffect, useState } from "react";

type Category = { id: string; name: string; path: string };
type Aspect = { name: string; required: boolean; selectionOnly: boolean; multi: boolean; values: string[] };

/**
 * eBay category + the item specifics eBay requires for it. Writes hidden form fields
 * (ebayCategoryId, ebayCategoryName, ebayAspects) that are saved with the item.
 */
export function EbayDetails({
  initialCategoryId,
  initialCategoryName,
  initialAspects,
  title,
  brand,
  itemFields,
}: {
  initialCategoryId?: string;
  initialCategoryName?: string;
  initialAspects: Record<string, string>;
  title: string;
  brand: string;
  /** Item fields used for a specific when it's left blank here (Brand, Size, Color…). */
  itemFields: Record<string, string>;
}) {
  const [category, setCategory] = useState<{ id: string; name: string } | null>(
    initialCategoryId ? { id: initialCategoryId, name: initialCategoryName || `Category ${initialCategoryId}` } : null,
  );
  const [suggestions, setSuggestions] = useState<Category[] | null>(null);
  const [aspects, setAspects] = useState<Aspect[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>(initialAspects);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const loadAspects = useCallback(async (categoryId: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/ebay/aspects?categoryId=${categoryId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setAspects(json.aspects);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load eBay details");
    }
  }, []);

  useEffect(() => {
    if (initialCategoryId) loadAspects(initialCategoryId);
  }, [initialCategoryId, loadAspects]);

  async function findCategories() {
    setBusy(true);
    setError(null);
    try {
      const q = [brand, title].filter(Boolean).join(" ");
      const res = await fetch(`/api/ebay/categories?q=${encodeURIComponent(q)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setSuggestions(json.categories);
      if (!json.categories.length) setError("eBay had no suggestions. Try a more descriptive title.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "eBay lookup failed");
    } finally {
      setBusy(false);
    }
  }

  function choose(c: Category) {
    setCategory({ id: c.id, name: c.path });
    setSuggestions(null);
    setAspects(null);
    loadAspects(c.id);
  }

  const filled = (a: Aspect) => Boolean(values[a.name]?.trim() || itemFields[a.name]?.trim());
  const required = aspects?.filter((a) => a.required) ?? [];
  const recommended = aspects?.filter((a) => !a.required) ?? [];
  const missing = required.filter((a) => !filled(a));
  const shown = showAll ? recommended : recommended.slice(0, 6);

  return (
    <div className="space-y-3 border-t border-stone-100 pt-4">
      <input type="hidden" name="ebayCategoryId" value={category?.id ?? ""} />
      <input type="hidden" name="ebayCategoryName" value={category?.name ?? ""} />
      <input type="hidden" name="ebayAspects" value={JSON.stringify(values)} />

      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">eBay details</h3>
        {aspects && (
          missing.length ? (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{missing.length} required missing</span>
          ) : (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">All required filled ✓</span>
          )
        )}
      </div>
      <p className="text-xs text-stone-500">
        Only needed if you post to eBay. eBay asks for different details in each category.
      </p>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-stone-600">Category:</span>
        <span className="font-medium">{category ? category.name : "Not chosen (eBay will guess from the title)"}</span>
        <button type="button" className="btn-secondary px-3 py-1" onClick={findCategories} disabled={busy || !title.trim()}>
          {busy ? "Searching…" : category ? "Change" : "Find eBay category"}
        </button>
        {category && (
          <button type="button" className="text-xs text-stone-500 underline" onClick={() => { setCategory(null); setAspects(null); }}>
            clear
          </button>
        )}
      </div>

      {suggestions && suggestions.length > 0 && (
        <div className="space-y-1 rounded-lg border border-stone-200 p-2">
          <p className="px-1 text-xs text-stone-500">Pick the best match:</p>
          {suggestions.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => choose(c)}
              className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-stone-100"
            >
              {c.path} <span className="text-xs text-stone-400">#{c.id}</span>
            </button>
          ))}
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {aspects && (
        <div className="space-y-3">
          {required.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {required.map((a) => (
                <AspectField key={a.name} aspect={a} value={values[a.name] ?? ""} fallback={itemFields[a.name]} onChange={(v) => setValues((s) => ({ ...s, [a.name]: v }))} />
              ))}
            </div>
          )}
          {recommended.length > 0 && (
            <>
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Recommended (helps buyers find it)</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {shown.map((a) => (
                  <AspectField key={a.name} aspect={a} value={values[a.name] ?? ""} fallback={itemFields[a.name]} onChange={(v) => setValues((s) => ({ ...s, [a.name]: v }))} />
                ))}
              </div>
              {recommended.length > 6 && (
                <button type="button" className="text-sm text-emerald-700 underline" onClick={() => setShowAll((x) => !x)}>
                  {showAll ? "Show fewer" : `Show ${recommended.length - 6} more`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function AspectField({
  aspect,
  value,
  fallback,
  onChange,
}: {
  aspect: Aspect;
  value: string;
  fallback?: string;
  onChange: (v: string) => void;
}) {
  const id = `aspect-${aspect.name.replace(/\W+/g, "-")}`;
  const label = (
    <label className="label" htmlFor={id}>
      {aspect.name}
      {aspect.required && <span className="text-red-600"> *</span>}
    </label>
  );
  const placeholder = fallback ? `${fallback} (from item)` : aspect.multi ? "One or more, comma separated" : "";

  if (aspect.selectionOnly && aspect.values.length && !aspect.multi) {
    return (
      <div>
        {label}
        <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{fallback ? `${fallback} (from item)` : "Choose…"}</option>
          {aspect.values.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </div>
    );
  }
  return (
    <div>
      {label}
      <input id={id} className="input" list={`${id}-list`} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      {aspect.values.length > 0 && (
        <datalist id={`${id}-list`}>
          {aspect.values.slice(0, 200).map((v) => <option key={v} value={v} />)}
        </datalist>
      )}
    </div>
  );
}
