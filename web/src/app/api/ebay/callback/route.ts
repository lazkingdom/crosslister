import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { appUrl } from "@/lib/app-url";
import { exchangeCode } from "@/lib/marketplaces/ebay";

// Set this URL as the "auth accepted URL" of your eBay RuName.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (query: string) => NextResponse.redirect(appUrl(`/connections?${query}`, req));

  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(appUrl("/login", req));

  const jar = await cookies();
  const expected = jar.get("ebay_oauth_state")?.value;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  if (url.searchParams.get("error")) {
    console.warn("eBay returned an error", url.searchParams.get("error"), url.searchParams.get("error_description"));
    return back("error=ebay_denied");
  }
  if (!code) {
    console.warn("eBay callback without code", Object.fromEntries(url.searchParams));
    return back("error=ebay_no_code");
  }
  if (!expected || state !== expected) {
    console.warn("eBay callback state mismatch", { hasCookie: Boolean(expected), hasState: Boolean(state) });
    return back("error=ebay_restart");
  }
  jar.delete("ebay_oauth_state");
  try {
    await exchangeCode(user.id, code);
    return back("connected=ebay");
  } catch (e) {
    console.error("eBay connect failed", e);
    return back("error=ebay_failed");
  }
}
