import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { syncAllEbaySales } from "@/lib/sync";

/**
 * Call every 5-15 minutes with header "Authorization: Bearer $CRON_SECRET".
 * Detects eBay sales (delisting the item elsewhere) and resets stuck extension tasks.
 */
async function handle(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ebay = await syncAllEbaySales();
  // Tasks claimed more than 15 minutes ago with no answer go back in the queue (max 3 tries).
  const stale = new Date(Date.now() - 15 * 60 * 1000);
  const requeued = await db.task.updateMany({
    where: { status: "CLAIMED", claimedAt: { lt: stale }, attempts: { lt: 3 } },
    data: { status: "PENDING" },
  });
  await db.task.updateMany({
    where: { status: "CLAIMED", claimedAt: { lt: stale }, attempts: { gte: 3 } },
    data: { status: "FAILED", error: "The extension did not finish this task" },
  });
  return NextResponse.json({ ebay, requeuedTasks: requeued.count });
}

export const GET = handle;
export const POST = handle;
