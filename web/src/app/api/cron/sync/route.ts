import { NextResponse } from "next/server";
import { autoImportEbay, requeueStaleTasks, syncAllEbaySales } from "@/lib/sync";
import { shrinkLargeStoredPhotos } from "@/lib/storage";
import { pullEbayEdits } from "@/lib/ebay-pull";
import { processPendingPhotos } from "@/lib/photo-jobs";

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
  // Sales first, so a listing that just sold isn't imported as available.
  const ebay = await syncAllEbaySales();
  const ebayImport = await autoImportEbay();
  const ebayEdits = await pullEbayEdits();
  const requeuedTasks = await requeueStaleTasks();
  const shrunkPhotos = await shrinkLargeStoredPhotos();
  const touchedUpPhotos = await processPendingPhotos();
  return NextResponse.json({ ebay, ebayImport, ebayEdits, requeuedTasks, shrunkPhotos, touchedUpPhotos });
}

export const GET = handle;
export const POST = handle;
