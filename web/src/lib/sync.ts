import "server-only";
import { db } from "./db";
import { markItemSold } from "./crosslist";
import { fetchRecentEbayOrders } from "./marketplaces/ebay";
import { toCents } from "./money";

/** Pull new eBay sales for every connected account and delist sold items elsewhere. */
export async function syncAllEbaySales() {
  const accounts = await db.marketplaceAccount.findMany({
    where: { marketplace: "EBAY", refreshToken: { not: null } },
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
          await markItemSold(account.userId, item.id, {
            marketplace: "EBAY",
            salePriceCents: toCents(line.lineItemCost.value) ?? 0,
            feesCents: perItemFee,
            externalOrderId: `${order.orderId}:${line.sku ?? line.legacyItemId}:${item.id}`,
            soldAt: new Date(order.creationDate),
          });
          summary.sales++;
        }
      }
    } catch (e) {
      summary.errors.push(`${account.userId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return summary;
}
