import { NextResponse } from "next/server";
import { requeueStaleTasks, syncAllEbaySales } from "@/lib/sync";

/**
 * Runs automatically every 10 minutes from inside the app (see src/instrumentation.ts);
 * can also be called by an outside scheduler with header "Authorization: Bearer $CRON_SECRET".
 * Detects eBay sales (delisting the item elsewhere) and resets stuck extension tasks.
 */
async function handle(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ebay = await syncAllEbaySales();
  const requeuedTasks = await requeueStaleTasks();
  return NextResponse.json({ ebay, requeuedTasks });
}

export const GET = handle;
export const POST = handle;
