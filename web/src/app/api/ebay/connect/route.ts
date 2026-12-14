import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { appUrl } from "@/lib/app-url";
import { ebayAuthorizeUrl, ebayConfigured } from "@/lib/marketplaces/ebay";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(appUrl("/login", req));
  if (!ebayConfigured()) {
    return NextResponse.redirect(appUrl("/connections?error=ebay_not_configured", req));
  }
  const state = randomBytes(16).toString("hex");
  (await cookies()).set("ebay_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    // Long enough to create or verify an eBay account in the middle of connecting.
    maxAge: 60 * 60,
    path: "/",
  });
  return NextResponse.redirect(ebayAuthorizeUrl(state));
}
