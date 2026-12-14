import "server-only";
import { db } from "./db";
import { markItemSold } from "./crosslist";
import { fetchRecentEbayOrders } from "./marketplaces/ebay";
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
