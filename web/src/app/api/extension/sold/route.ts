import { getUserFromBearer } from "@/lib/auth";
import { db } from "@/lib/db";
import { markItemSold } from "@/lib/crosslist";
import { json, preflight } from "@/lib/extension-api";
import { toCents } from "@/lib/money";

export const OPTIONS = preflight;

/** The extension reports a sale it saw on a marketplace (e.g. a Poshmark "sold" notification). */
export async function POST(req: Request) {
  const user = await getUserFromBearer(req);
  if (!user) return json({ error: "Invalid token" }, 401);
  const body = (await req.json()) as { marketplace: string; externalId: string; price?: number; orderId?: string };

  const listing = await db.listing.findFirst({
    where: { marketplace: body.marketplace as never, externalId: body.externalId, item: { userId: user.id } },
  });
  if (!listing) return json({ error: "No matching listing" }, 404);

  await markItemSold(user.id, listing.itemId, {
    marketplace: listing.marketplace,
    salePriceCents: toCents(body.price ?? null) ?? listing.priceCents ?? 0,
    // Our own listing id is unique across all users; marketplace ids might not be.
    externalOrderId: body.orderId ? `${user.id}:${body.orderId}` : `listing:${listing.id}`,
  });
  return json({ ok: true });
}
