import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getEbayAccount, getEbayAspects } from "@/lib/marketplaces/ebay";

/** The item specifics eBay requires or recommends for ?categoryId=. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const account = await getEbayAccount(user.id);
  if (!account) return NextResponse.json({ error: "Connect eBay on the Connections page first." }, { status: 400 });
  const categoryId = new URL(req.url).searchParams.get("categoryId")?.trim();
  if (!categoryId || !/^\d+$/.test(categoryId)) return NextResponse.json({ error: "Pick a category first." }, { status: 400 });
  try {
    return NextResponse.json({ aspects: await getEbayAspects(account, categoryId) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "eBay lookup failed" }, { status: 502 });
  }
}
