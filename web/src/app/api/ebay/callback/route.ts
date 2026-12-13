import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { exchangeCode } from "@/lib/marketplaces/ebay";

// Set this URL as the "auth accepted URL" of your eBay RuName.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));

  const jar = await cookies();
  const expected = jar.get("ebay_oauth_state")?.value;
  jar.delete("ebay_oauth_state");
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) {
    return NextResponse.redirect(new URL("/connections?error=ebay_denied", req.url));
  }
  try {
    await exchangeCode(user.id, code);
    return NextResponse.redirect(new URL("/connections?connected=ebay", req.url));
  } catch (e) {
    console.error("eBay connect failed", e);
    return NextResponse.redirect(new URL("/connections?error=ebay_failed", req.url));
  }
}
