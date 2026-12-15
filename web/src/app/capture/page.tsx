import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { NewCaptureItem } from "@/components/NewCaptureItem";

export default async function CapturePage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/capture");
  const { q = "" } = await searchParams;

  const items = await db.item.findMany({
    where: {
      userId: user.id,
      status: { in: ["DRAFT", "ACTIVE"] },
      ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { sku: { contains: q, mode: "insensitive" } }] } : {}),
    },
    include: { images: { orderBy: { position: "asc" }, take: 1 }, _count: { select: { images: true } } },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  return (
    <div className="space-y-5">
      <NewCaptureItem />

      <div>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Or add photos to an item</h2>
        <form className="mb-3">
          <input className="input" name="q" defaultValue={q} placeholder="Search your items" />
        </form>
        <div className="divide-y divide-stone-100 overflow-hidden rounded-xl border border-stone-200 bg-surface">
          {items.length === 0 && <p className="p-4 text-sm text-stone-500">No items yet. Start a new one above.</p>}
          {items.map((item) => (
            <Link key={item.id} href={`/capture/${item.id}`} className="flex items-center gap-3 p-3 active:bg-stone-100">
              <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-stone-100">
                {item.images[0] && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/uploads/${item.images[0].fileName}`} alt="" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{item.title}</div>
                <div className="text-xs text-stone-500">
                  {item._count.images} photo{item._count.images === 1 ? "" : "s"} · {item.status === "DRAFT" ? "Draft" : "Active"}
                </div>
              </div>
              <span className="text-stone-400">›</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
