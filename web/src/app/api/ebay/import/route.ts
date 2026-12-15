import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getEbayAccount } from "@/lib/marketplaces/ebay";
import { listActiveEbayListings } from "@/lib/marketplaces/ebay-trading";
import { importEbayListing } from "@/lib/ebay-import";

export const maxDuration = 120;

async function account() {
  const user = await getCurrentUser();
  if (!user) return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  const acc = await getEbayAccount(user.id);
  if (!acc) return { error: NextResponse.json({ error: "Connect eBay on the Connections page first." }, { status: 400 }) };
  return { user, acc };
}

/** Active eBay listings, marked with whether they're already in Crosslister. */
export async function GET() {
  const a = await account();
  if ("error" in a) return a.error;
  try {
    const listings = await listActiveEbayListings(a.acc);
    const known = new Set(
      (
        await db.listing.findMany({
          where: { marketplace: "EBAY", item: { userId: a.user.id }, externalId: { in: listings.map((l) => l.itemId) } },
          select: { externalId: true },
        })
      ).map((l) => l.externalId),
    );
    return NextResponse.json({ listings: listings.map((l) => ({ ...l, imported: known.has(l.itemId) })) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "eBay lookup failed" }, { status: 502 });
  }
}

/** Import one listing: { itemId }. Called once per listing so a big import shows progress. */
export async function POST(req: Request) {
  const a = await account();
  if ("error" in a) return a.error;
  const { itemId } = (await req.json().catch(() => ({}))) as { itemId?: string };
  if (!itemId || !/^\d+$/.test(itemId)) return NextResponse.json({ error: "Missing eBay item number" }, { status: 400 });
  try {
    return NextResponse.json(await importEbayListing(a.user.id, a.acc, itemId));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Import failed" }, { status: 502 });
  }
}
