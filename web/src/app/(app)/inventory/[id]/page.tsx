import Link from "next/link";
import { ListingLinkForm } from "@/components/ListingLinkForm";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { MARKETPLACES, marketplaceInfo } from "@/lib/marketplaces";
import { ItemForm } from "@/components/ItemForm";
import { StatusBadge } from "@/components/StatusBadge";
import { crosslistAction, delistAction, deleteItem, markSoldAction } from "../../actions";

export default async function ItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; ebay?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { saved, ebay: ebayPush } = await searchParams;
  const loadedAt = Date.now(); // before reading photos, so nothing added meanwhile is missed
  const item = await db.item.findFirst({
    where: { id, userId: user.id },
    include: {
      images: { orderBy: { position: "asc" } },
      listings: { orderBy: { createdAt: "asc" } },
      sales: { orderBy: { soldAt: "desc" } },
    },
  });
  if (!item) notFound();

  const [ebay, extensionSeen] = await Promise.all([
    db.marketplaceAccount.findUnique({ where: { userId_marketplace: { userId: user.id, marketplace: "EBAY" } } }),
    Promise.resolve(user.extensionLastSeen),
  ]);
  const attrs = (item.attributes ?? {}) as Record<string, unknown>;
  const text = (k: string) => (attrs[k] === undefined || attrs[k] === null ? undefined : String(attrs[k]));
  const activeListing = new Set(item.listings.filter((l) => ["LISTED", "POSTING", "QUEUED"].includes(l.status)).map((l) => l.marketplace));
  const extensionOnline = extensionSeen && Date.now() - extensionSeen.getTime() < 10 * 60 * 1000;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/inventory" className="text-sm text-stone-500 hover:text-stone-800">← Inventory</Link>
        <h1 className="text-2xl font-semibold">{item.title}</h1>
        <StatusBadge status={item.status} />
        <span className="text-sm text-stone-500">SKU {item.sku}</span>
        {item.images.length > 0 && (
          <a href={`/api/items/${item.id}/photos/download`} download className="btn-secondary ml-auto text-sm">
            ⬇ Download photos ({item.images.length})
          </a>
        )}
        {saved && <span className="text-sm text-emerald-700">Saved ✓</span>}
        {ebayPush === "updated" && <span className="text-sm text-emerald-700">eBay listing updated ✓</span>}
        {ebayPush === "failed" && <span className="text-sm text-red-600">eBay listing not updated (see eBay below)</span>}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-4">
          <h2 className="font-semibold">Crosslist</h2>
          {item.status === "SOLD" ? (
            <p className="text-sm text-stone-500">This item is sold.</p>
          ) : (
            <form action={crosslistAction} className="space-y-3">
              <input type="hidden" name="itemId" value={item.id} />
              <div className="grid grid-cols-2 gap-2">
                {MARKETPLACES.map((m) => {
                  const needsSetup = m.id === "EBAY" && !ebay;
                  const disabled = !m.supported || needsSetup || activeListing.has(m.id);
                  return (
                    <label key={m.id} className={`flex items-center gap-2 rounded-lg border p-2 text-sm ${disabled ? "opacity-50" : "cursor-pointer hover:bg-stone-50"}`}>
                      <input type="checkbox" name="marketplace" value={m.id} disabled={disabled} />
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: m.color }} />
                      <span>{m.name}</span>
                      <span className="ml-auto text-xs text-stone-400">
                        {!m.supported ? "soon" : activeListing.has(m.id) ? "listed" : needsSetup ? "connect" : m.mode === "extension" ? "extension" : "API"}
                      </span>
                    </label>
                  );
                })}
              </div>
              {!extensionOnline && (
                <p className="text-xs text-amber-700">
                  Sites other than eBay are posted by the browser extension. It hasn&apos;t checked in recently: open Chrome with the extension enabled. <Link className="underline" href="/connections">Setup</Link>
                </p>
              )}
              <button className="btn-primary">Post to selected</button>
            </form>
          )}

          {item.listings.length > 0 && (
            <div className="divide-y divide-stone-100 rounded-lg border border-stone-200">
              {item.listings.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                  <span className="font-medium">{marketplaceInfo(l.marketplace).name}</span>
                  <StatusBadge status={l.status} />
                  {l.url && <a href={l.url} target="_blank" className="text-emerald-700 underline" rel="noreferrer">View</a>}
                  {["LISTED", "QUEUED", "ERROR", "POSTING"].includes(l.status) && (
                    <form action={delistAction} className="ml-auto">
                      <input type="hidden" name="listingId" value={l.id} />
                      <input type="hidden" name="itemId" value={item.id} />
                      <button className="text-xs text-red-700 hover:underline">{l.externalId ? "Delist" : "Cancel"}</button>
                    </form>
                  )}
                  {l.error && <p className="w-full text-xs text-red-600">{l.error}</p>}
                  {l.marketplace !== "EBAY" && (["POSTING", "QUEUED", "ERROR"].includes(l.status) || (l.status === "LISTED" && !l.url)) && (
                    <ListingLinkForm listingId={l.id} siteName={marketplaceInfo(l.marketplace).name} open={l.status === "POSTING" || (l.status === "LISTED" && !l.url)} />
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card space-y-4">
          <h2 className="font-semibold">Record a sale</h2>
          <p className="text-sm text-stone-500">
            eBay sales are detected automatically. For other sites, record the sale here and the item is delisted everywhere else.
          </p>
          {item.status !== "SOLD" && (
            <form action={markSoldAction} className="grid grid-cols-2 gap-3">
              <input type="hidden" name="itemId" value={item.id} />
              <div>
                <label className="label">Sold on</label>
                <select className="input" name="marketplace">
                  {MARKETPLACES.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Sale price ($)</label>
                <input className="input" name="salePrice" inputMode="decimal" defaultValue={(item.priceCents / 100).toFixed(2)} />
              </div>
              <div>
                <label className="label">Fees ($)</label>
                <input className="input" name="fees" inputMode="decimal" />
              </div>
              <div>
                <label className="label">Shipping you paid ($)</label>
                <input className="input" name="shipping" inputMode="decimal" />
              </div>
              <button className="btn-secondary col-span-2">Mark sold & delist elsewhere</button>
            </form>
          )}
          {item.sales.map((s) => (
            <div key={s.id} className="rounded-lg bg-violet-50 p-3 text-sm">
              Sold on {marketplaceInfo(s.marketplace).name} for {formatMoney(s.salePriceCents)} on {s.soldAt.toLocaleDateString()}
              {s.feesCents ? ` · fees ${formatMoney(s.feesCents)}` : ""}
            </div>
          ))}
        </section>
      </div>

      <ItemForm
        initial={{
          id: item.id,
          title: item.title,
          description: item.description,
          brand: item.brand,
          category: item.category,
          size: item.size,
          color: item.color,
          condition: item.condition,
          price: (item.priceCents / 100).toFixed(2),
          cost: item.costCents !== null ? (item.costCents / 100).toFixed(2) : "",
          quantity: item.quantity,
          tags: item.tags.join(", "),
          material: text("material"),
          style: text("style"),
          ebayCategoryId: text("ebayCategoryId"),
          ebayCategoryName: text("ebayCategoryName"),
          ebayAspects: (attrs.ebayAspects ?? {}) as Record<string, string>,
          originalPrice: text("originalPrice"),
          weightLb: text("weightLb"),
          weightOz: text("weightOz"),
          lengthIn: text("lengthIn"),
          widthIn: text("widthIn"),
          heightIn: text("heightIn"),
          images: item.images.map((i) => i.fileName),
          loadedAt,
        }}
      />

      <form action={deleteItem} className="flex justify-end">
        <input type="hidden" name="id" value={item.id} />
        <button className="btn-danger">Delist everywhere & archive</button>
      </form>
    </div>
  );
}
