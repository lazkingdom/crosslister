import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getEbayAccount, searchEbayCategories } from "@/lib/marketplaces/ebay";

/** eBay category suggestions for ?q= (the item title). */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const account = await getEbayAccount(user.id);
  if (!account) return NextResponse.json({ error: "Connect eBay on the Connections page first." }, { status: 400 });
  const q = new URL(req.url).searchParams.get("q")?.trim();
  if (!q) return NextResponse.json({ error: "Enter a title first." }, { status: 400 });
  try {
    return NextResponse.json({ categories: await searchEbayCategories(account, q) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "eBay lookup failed" }, { status: 502 });
  }
}
