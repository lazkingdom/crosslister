import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { MARKETPLACES, marketplaceInfo } from "@/lib/marketplaces";

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await requireUser();
  const { days = "30" } = await searchParams;
  const since = days === "all" ? new Date(0) : new Date(Date.now() - Number(days) * 24 * 60 * 60 * 1000);

  const [sales, activeCount, activeValue] = await Promise.all([
    db.sale.findMany({
      where: { item: { userId: user.id }, soldAt: { gte: since } },
      include: { item: { select: { title: true, costCents: true, createdAt: true } } },
      orderBy: { soldAt: "desc" },
    }),
    db.item.count({ where: { userId: user.id, status: "ACTIVE" } }),
    db.item.aggregate({ where: { userId: user.id, status: "ACTIVE" }, _sum: { priceCents: true } }),
  ]);

  const revenue = sales.reduce((s, x) => s + x.salePriceCents, 0);
  const fees = sales.reduce((s, x) => s + x.feesCents + x.shippingCents, 0);
  const cost = sales.reduce((s, x) => s + (x.item.costCents ?? 0), 0);
  const profit = revenue - fees - cost;
  const daysToSell = sales.length
    ? sales.reduce((s, x) => s + (x.soldAt.getTime() - x.item.createdAt.getTime()) / 86400000, 0) / sales.length
    : null;

  const byMarket = MARKETPLACES.map((m) => {
    const list = sales.filter((s) => s.marketplace === m.id);
    return {
      ...m,
      count: list.length,
      revenue: list.reduce((s, x) => s + x.salePriceCents, 0),
      profit: list.reduce((s, x) => s + x.salePriceCents - x.feesCents - x.shippingCents - (x.item.costCents ?? 0), 0),
    };
  }).filter((m) => m.count > 0);
  const maxRevenue = Math.max(1, ...byMarket.map((m) => m.revenue));

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Analytics</h1>
        <div className="ml-auto flex gap-1 rounded-lg bg-stone-100 p-1 text-sm">
          {["7", "30", "90", "365", "all"].map((d) => (
            <a key={d} href={`?days=${d}`} className={`rounded-md px-3 py-1 ${days === d ? "bg-surface shadow-sm" : "text-stone-600"}`}>
              {d === "all" ? "All time" : `${d}d`}
            </a>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <Stat label="Items sold" value={String(sales.length)} />
        <Stat label="Revenue" value={formatMoney(revenue)} />
        <Stat label="Profit" value={formatMoney(profit)} hint="after fees, shipping & cost" />
        <Stat label="Avg days to sell" value={daysToSell === null ? "—" : daysToSell.toFixed(1)} />
        <Stat label="Active listings" value={String(activeCount)} hint={`${formatMoney(activeValue._sum.priceCents ?? 0)} listed`} />
      </div>

      <section className="card">
        <h2 className="mb-4 font-semibold">Sales by marketplace</h2>
        {byMarket.length === 0 ? (
          <p className="text-sm text-stone-500">No sales in this period yet.</p>
        ) : (
          <div className="space-y-3">
            {byMarket.map((m) => (
              <div key={m.id} className="grid grid-cols-[140px_1fr_auto] items-center gap-3 text-sm">
                <span>{m.name}</span>
                <div className="h-3 rounded-full bg-stone-100">
                  <div className="h-3 rounded-full" style={{ width: `${(m.revenue / maxRevenue) * 100}%`, background: m.color }} />
                </div>
                <span className="tabular-nums text-stone-600">
                  {m.count} sold · {formatMoney(m.revenue)} · profit {formatMoney(m.profit)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="mb-3 font-semibold">Recent sales</h2>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-stone-500">
            <tr><th className="py-2">Item</th><th>Where</th><th>Date</th><th className="text-right">Price</th><th className="text-right">Profit</th></tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {sales.slice(0, 50).map((s) => (
              <tr key={s.id}>
                <td className="py-2">{s.item.title}</td>
                <td>{marketplaceInfo(s.marketplace).name}</td>
                <td>{s.soldAt.toLocaleDateString()}</td>
                <td className="text-right tabular-nums">{formatMoney(s.salePriceCents)}</td>
                <td className="text-right tabular-nums">{formatMoney(s.salePriceCents - s.feesCents - s.shippingCents - (s.item.costCents ?? 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card">
      <div className="text-xs uppercase tracking-wide text-stone-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="text-xs text-stone-400">{hint}</div>}
    </div>
  );
}
