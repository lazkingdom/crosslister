import Link from "next/link";
import type { ItemStatus } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { marketplaceInfo } from "@/lib/marketplaces";
import { StatusBadge } from "@/components/StatusBadge";

const FILTERS: { id: ItemStatus | "ALL"; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "DRAFT", label: "Drafts" },
  { id: "ACTIVE", label: "Active" },
  { id: "SOLD", label: "Sold" },
];

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const user = await requireUser();
  const { status = "ALL", q = "" } = await searchParams;
  const items = await db.item.findMany({
    where: {
      userId: user.id,
      status: status === "ALL" ? { not: "ARCHIVED" } : (status as ItemStatus),
      ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { sku: { contains: q, mode: "insensitive" } }, { brand: { contains: q, mode: "insensitive" } }] } : {}),
    },
    include: { images: { orderBy: { position: "asc" }, take: 1 }, listings: true },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Inventory</h1>
        <div className="flex gap-1 rounded-lg bg-stone-100 p-1 text-sm">
          {FILTERS.map((f) => (
            <Link
              key={f.id}
              href={`/inventory?status=${f.id}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              className={`rounded-md px-3 py-1 ${status === f.id ? "bg-surface shadow-sm" : "text-stone-600"}`}
            >
              {f.label}
            </Link>
          ))}
        </div>
        <form className="ml-auto flex gap-2">
          <input type="hidden" name="status" value={status} />
          <input className="input w-56" name="q" defaultValue={q} placeholder="Search title, brand, SKU" />
        </form>
        <div className="flex gap-2">
          <Link href="/inventory/import" className="btn-secondary">Import from eBay</Link>
          <Link href="/inventory/new" className="btn-primary">+ New item</Link>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="card text-center text-stone-500">
          <p className="mb-3">No items yet.</p>
          <Link href="/inventory/new" className="btn-primary">Add your first item</Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-stone-200 bg-surface">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-left text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th className="p-3">Item</th>
                <th className="p-3">Price</th>
                <th className="p-3">Status</th>
                <th className="p-3">Listed on</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {items.map((item) => (
                <tr key={item.id} className="hover:bg-stone-50">
                  <td className="p-3">
                    <Link href={`/inventory/${item.id}`} className="flex items-center gap-3">
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md bg-stone-100">
                        {item.images[0] && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={`/api/uploads/${item.images[0].fileName}`} alt="" className="h-full w-full object-cover" />
                        )}
                      </div>
                      <div>
                        <div className="font-medium">{item.title}</div>
                        <div className="text-xs text-stone-500">{[item.brand, item.size, item.sku].filter(Boolean).join(" · ")}</div>
                      </div>
                    </Link>
                  </td>
                  <td className="p-3">{formatMoney(item.priceCents)}</td>
                  <td className="p-3"><StatusBadge status={item.status} /></td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1">
                      {item.listings
                        .filter((l) => !["DELISTED"].includes(l.status))
                        .map((l) => (
                          <span
                            key={l.id}
                            title={`${marketplaceInfo(l.marketplace).name}: ${l.status}${l.error ? ` — ${l.error}` : ""}`}
                            className={`rounded px-1.5 py-0.5 text-xs font-medium text-white ${l.status === "ERROR" ? "ring-2 ring-red-500" : ""}`}
                            style={{ background: marketplaceInfo(l.marketplace).color, opacity: l.status === "LISTED" || l.status === "SOLD" ? 1 : 0.5 }}
                          >
                            {marketplaceInfo(l.marketplace).name}
                          </span>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
