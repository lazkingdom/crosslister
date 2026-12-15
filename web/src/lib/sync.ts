import "server-only";
import { db } from "./db";
import { markItemSold } from "./crosslist";
import { fetchRecentEbayOrders } from "./marketplaces/ebay";
import { listActiveEbayListings } from "./marketplaces/ebay-trading";
import { importEbayListing } from "./ebay-import";
import { toCents } from "./money";

/** Pull new eBay sales for every connected account (or one user's) and delist sold items elsewhere. */
export async function syncAllEbaySales(userId?: string) {
  const accounts = await db.marketplaceAccount.findMany({
    where: { marketplace: "EBAY", refreshToken: { not: null }, ...(userId ? { userId } : {}) },
  });
  const summary = { accounts: accounts.length, sales: 0, errors: [] as string[] };

  for (const account of accounts) {
    try {
      const orders = await fetchRecentEbayOrders(account);
      for (const order of orders) {
        const perItemFee = order.totalMarketplaceFee
          ? Math.round((toCents(order.totalMarketplaceFee.value) ?? 0) / Math.max(order.lineItems.length, 1))
          : 0;
        for (const line of order.lineItems) {
          const item =
            (line.sku && (await db.item.findFirst({ where: { userId: account.userId, sku: line.sku } }))) ||
            (line.legacyItemId &&
              (await db.listing.findFirst({
                where: { marketplace: "EBAY", externalId: line.legacyItemId, item: { userId: account.userId } },
                include: { item: true },
              }))?.item);
          if (!item) continue;
          const already = await db.sale.findFirst({ where: { itemId: item.id } });
          if (!already) summary.sales++;
          await markItemSold(account.userId, item.id, {
            marketplace: "EBAY",
            salePriceCents: toCents(line.lineItemCost.value) ?? 0,
            feesCents: perItemFee,
            externalOrderId: `${order.orderId}:${line.sku ?? line.legacyItemId}:${item.id}`,
            soldAt: new Date(order.creationDate),
          });
        }
      }
      await db.marketplaceAccount.update({ where: { id: account.id }, data: { lastSyncError: null } });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      summary.errors.push(`${account.userId}: ${message}`);
      await db.marketplaceAccount.update({ where: { id: account.id }, data: { lastSyncError: message.slice(0, 500) } }).catch(() => {});
    }
  }
  return summary;
}

/** Extension tasks claimed long ago with no answer go back in the queue (max 3 tries). */
export async function requeueStaleTasks() {
  const stale = new Date(Date.now() - 15 * 60 * 1000);
  const requeued = await db.task.updateMany({
    where: { status: "CLAIMED", claimedAt: { lt: stale }, attempts: { lt: 3 } },
    data: { status: "PENDING" },
  });
  await db.task.updateMany({
    where: { status: "CLAIMED", claimedAt: { lt: stale }, attempts: { gte: 3 } },
    data: { status: "FAILED", error: "The extension did not finish this task" },
  });
  return requeued.count;
}

const IMPORTS_PER_RUN = 25;

/**
 * Bring in listings created directly on eBay since the last check (for accounts with
 * auto-import on). Listings Crosslister posted itself are recognised by item number or SKU.
 */
export async function autoImportEbay(userId?: string) {
  const accounts = await db.marketplaceAccount.findMany({
    where: { marketplace: "EBAY", refreshToken: { not: null }, ...(userId ? { userId } : { autoImport: true }) },
  });
  const summary = { accounts: accounts.length, imported: 0, errors: [] as string[] };
  for (const account of accounts) {
    let count = 0;
    try {
      // First run: start the clock now, so only listings created from here on come in automatically.
      if (!account.autoImportSince) {
        await db.marketplaceAccount.update({ where: { id: account.id }, data: { autoImportSince: new Date() } });
        continue;
      }
      const since = account.autoImportSince.getTime();
      const active = (await listActiveEbayListings(account)).filter(
        (a) => !a.startTime || new Date(a.startTime).getTime() >= since,
      );
      const known = await db.listing.findMany({
        where: { marketplace: "EBAY", item: { userId: account.userId }, externalId: { in: active.map((a) => a.itemId) } },
        select: { externalId: true },
      });
      const skus = await db.item.findMany({
        where: { userId: account.userId, sku: { in: active.map((a) => a.sku).filter((x): x is string => Boolean(x)) } },
        select: { sku: true },
      });
      const knownIds = new Set(known.map((k) => k.externalId));
      const knownSkus = new Set(skus.map((x) => x.sku));
      const fresh = active.filter((a) => !knownIds.has(a.itemId) && !(a.sku && knownSkus.has(a.sku)));
      for (const listing of fresh.slice(0, IMPORTS_PER_RUN)) {
        try {
          const r = await importEbayListing(account.userId, account, listing.itemId);
          if (!r.skipped) count++;
        } catch (e) {
          summary.errors.push(`${listing.itemId}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } catch (e) {
      summary.errors.push(`${account.userId}: ${e instanceof Error ? e.message : String(e)}`);
    }
    summary.imported += count;
    await db.marketplaceAccount.update({ where: { id: account.id }, data: { lastImportAt: new Date(), lastImportCount: count } });
  }
  return summary;
}
