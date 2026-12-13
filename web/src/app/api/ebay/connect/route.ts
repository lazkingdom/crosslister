import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { ebayAuthorizeUrl, ebayConfigured } from "@/lib/marketplaces/ebay";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  if (!ebayConfigured()) {
    return NextResponse.redirect(new URL("/connections?error=ebay_not_configured", req.url));
  }
  const state = randomBytes(16).toString("hex");
  (await cookies()).set("ebay_oauth_state", state, { httpOnly: true, sameSite: "lax", maxAge: 600, path: "/" });
  return NextResponse.redirect(ebayAuthorizeUrl(state));
}
