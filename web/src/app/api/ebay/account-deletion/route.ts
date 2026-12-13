import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/**
 * eBay Marketplace Account Deletion notifications (required for production keys).
 * Set in eBay's developer portal (Alerts & Notifications):
 *   endpoint            = {APP_URL}/api/ebay/account-deletion
 *   verification token  = EBAY_VERIFICATION_TOKEN
 */
const endpointUrl = () => `${(process.env.APP_URL ?? "").replace(/\/$/, "")}/api/ebay/account-deletion`;

// eBay checks the endpoint by sending ?challenge_code=... and expects a hash back.
export async function GET(req: Request) {
  const challengeCode = new URL(req.url).searchParams.get("challenge_code");
  const token = process.env.EBAY_VERIFICATION_TOKEN;
  if (!challengeCode || !token) return NextResponse.json({ error: "Missing challenge_code or token" }, { status: 400 });
  const challengeResponse = createHash("sha256").update(challengeCode).update(token).update(endpointUrl()).digest("hex");
  return NextResponse.json({ challengeResponse });
}

type DeletionNotice = {
  metadata?: { topic?: string };
  notification?: { data?: { username?: string; userId?: string } };
};

// eBay tells us an eBay user deleted their account: remove the connection and tokens we hold for them.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as DeletionNotice;
  const data = body.notification?.data;
  if (body.metadata?.topic === "MARKETPLACE_ACCOUNT_DELETION" && (data?.userId || data?.username)) {
    await db.marketplaceAccount.deleteMany({
      where: {
        marketplace: "EBAY",
        OR: [
          ...(data.userId ? [{ externalUserId: data.userId }] : []),
          ...(data.username ? [{ username: data.username }] : []),
        ],
      },
    });
  }
  // eBay only needs a 2xx acknowledgement.
  return new Response(null, { status: 204 });
}
