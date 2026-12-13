import { getUserFromBearer } from "@/lib/auth";
import { db } from "@/lib/db";
import { json, preflight } from "@/lib/extension-api";
import { imageUrl } from "@/lib/storage";

export const OPTIONS = preflight;

/** Hands the extension its next task, with everything needed to fill the listing form. */
export async function POST(req: Request) {
  const user = await getUserFromBearer(req);
  if (!user) return json({ error: "Invalid token" }, 401);

  const body = (await req.json().catch(() => ({}))) as { marketplaces?: string[] };
  const next = await db.task.findFirst({
    where: {
      userId: user.id,
      status: "PENDING",
      ...(body.marketplaces?.length ? { marketplace: { in: body.marketplaces as never } } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
  if (!next) return json({ task: null });

  // Claim atomically so two browsers can't take the same task.
  const claimed = await db.task.updateMany({
    where: { id: next.id, status: "PENDING" },
    data: { status: "CLAIMED", claimedAt: new Date(), attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return json({ task: null });

  const listing = await db.listing.findUniqueOrThrow({
    where: { id: next.listingId },
    include: { item: { include: { images: { orderBy: { position: "asc" } } } } },
  });
  if (next.type === "POST") await db.listing.update({ where: { id: listing.id }, data: { status: "POSTING" } });

  const origin = process.env.APP_URL || new URL(req.url).origin;
  const { item } = listing;
  return json({
    task: {
      id: next.id,
      type: next.type,
      marketplace: next.marketplace,
      listing: { id: listing.id, externalId: listing.externalId, url: listing.url },
      item: {
        id: item.id,
        sku: item.sku,
        title: item.title,
        description: item.description,
        brand: item.brand,
        category: item.category,
        size: item.size,
        color: item.color,
        condition: item.condition,
        price: (listing.priceCents ?? item.priceCents) / 100,
        originalPrice: item.attributes && typeof item.attributes === "object" ? (item.attributes as Record<string, unknown>).originalPrice ?? null : null,
        quantity: item.quantity,
        tags: item.tags,
        images: item.images.map((img) => `${origin.replace(/\/$/, "")}${imageUrl(img.fileName)}`),
      },
    },
  });
}
