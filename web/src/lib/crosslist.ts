import "server-only";
import type { Marketplace } from "@prisma/client";
import { db } from "./db";
import { marketplaceInfo } from "./marketplaces";
import { getEbayAccount, publishToEbay, withdrawFromEbay, EbayError } from "./marketplaces/ebay";
import { endEbayListing } from "./marketplaces/ebay-trading";

const errorMessage = (e: unknown) =>
  e instanceof EbayError || e instanceof Error ? e.message : "Unexpected error";

/**
 * Post an item to the chosen marketplaces.
 * API marketplaces (eBay) are posted right away; extension marketplaces get a task
 * that the browser extension picks up.
 */
export async function crosslistItem(userId: string, itemId: string, marketplaces: Marketplace[]) {
  const item = await db.item.findFirstOrThrow({
    where: { id: itemId, userId },
    include: { images: { orderBy: { position: "asc" } } },
  });
  if (item.status === "SOLD") throw new Error("This item is already sold.");

  const results: { marketplace: Marketplace; ok: boolean; error?: string }[] = [];
  for (const marketplace of marketplaces) {
    const info = marketplaceInfo(marketplace);
    if (!info?.supported) {
      results.push({ marketplace, ok: false, error: `${info?.name ?? marketplace} is not supported yet` });
      continue;
    }
    const listing = await db.listing.upsert({
      where: { itemId_marketplace: { itemId, marketplace } },
      create: { itemId, marketplace, status: "QUEUED", priceCents: item.priceCents },
      update: { status: "QUEUED", error: null, priceCents: item.priceCents },
    });

    if (info.mode === "api") {
      try {
        await db.listing.update({ where: { id: listing.id }, data: { status: "POSTING" } });
        if (marketplace === "EBAY") {
          const res = await publishToEbay(userId, item, item.priceCents);
          await db.listing.update({
            where: { id: listing.id },
            data: {
              status: "LISTED",
              externalId: res.listingId,
              url: res.url,
              listedAt: new Date(),
              meta: { offerId: res.offerId, categoryId: res.categoryId },
            },
          });
        }
        results.push({ marketplace, ok: true });
      } catch (e) {
        await db.listing.update({ where: { id: listing.id }, data: { status: "ERROR", error: errorMessage(e) } });
        results.push({ marketplace, ok: false, error: errorMessage(e) });
      }
    } else {
      // Cancel any older open tasks for this listing, then queue a fresh one.
      await db.task.updateMany({
        where: { listingId: listing.id, status: { in: ["PENDING", "CLAIMED"] } },
        data: { status: "FAILED", error: "Replaced by a newer request" },
      });
      await db.task.create({ data: { userId, listingId: listing.id, type: "POST", marketplace } });
      results.push({ marketplace, ok: true });
    }
  }
  if (item.status === "DRAFT") await db.item.update({ where: { id: itemId }, data: { status: "ACTIVE" } });
  return results;
}

/** Remove one listing from its marketplace. */
export async function delistListing(userId: string, listingId: string, reason: "sold_elsewhere" | "manual") {
  const listing = await db.listing.findFirstOrThrow({ where: { id: listingId, item: { userId } } });
  if (["DELISTED", "SOLD"].includes(listing.status)) return;

  // Never posted (still queued or failed): just cancel.
  if (["QUEUED", "ERROR"].includes(listing.status) && !listing.externalId) {
    await db.task.updateMany({
      where: { listingId, status: { in: ["PENDING", "CLAIMED"] } },
      data: { status: "FAILED", error: "Cancelled" },
    });
    await db.listing.update({ where: { id: listingId }, data: { status: "DELISTED", delistedAt: new Date() } });
    return;
  }

  const info = marketplaceInfo(listing.marketplace);
  if (info.mode === "api") {
    try {
      if (listing.marketplace === "EBAY") {
        const offerId = (listing.meta as { offerId?: string })?.offerId;
        if (offerId) await withdrawFromEbay(userId, offerId);
        // Listings imported from eBay were made on eBay's site: end them through the Trading API.
        else if (listing.externalId) {
          const account = await getEbayAccount(userId);
          if (!account) throw new Error("eBay is not connected.");
          await endEbayListing(account, listing.externalId);
        }
      }
      await db.listing.update({ where: { id: listingId }, data: { status: "DELISTED", delistedAt: new Date(), error: null } });
    } catch (e) {
      await db.listing.update({ where: { id: listingId }, data: { status: "ERROR", error: `Delist failed: ${errorMessage(e)}` } });
    }
  } else {
    await db.listing.update({ where: { id: listingId }, data: { status: "DELISTING" } });
    await db.task.create({ data: { userId, listingId, type: "DELIST", marketplace: listing.marketplace } });
  }
  void reason;
}

/**
 * Record a sale and take the item down everywhere else.
 * Safe to call more than once for the same order.
 */
export async function markItemSold(
  userId: string,
  itemId: string,
  sale: { marketplace: Marketplace; salePriceCents: number; feesCents?: number; shippingCents?: number; externalOrderId?: string; soldAt?: Date },
) {
  const item = await db.item.findFirstOrThrow({ where: { id: itemId, userId }, include: { listings: true } });

  // Same sale reported twice (e.g. the eBay sync runs again): record it only once.
  if (sale.externalOrderId) {
    const existing = await db.sale.findFirst({
      where: { marketplace: sale.marketplace, externalOrderId: sale.externalOrderId, item: { userId } },
    });
    if (existing) return existing;
  }

  const created = await db.sale.create({
    data: {
      itemId,
      marketplace: sale.marketplace,
      salePriceCents: sale.salePriceCents,
      feesCents: sale.feesCents ?? 0,
      shippingCents: sale.shippingCents ?? 0,
      externalOrderId: sale.externalOrderId,
      soldAt: sale.soldAt ?? new Date(),
    },
  });

  const remaining = item.quantity - 1;
  await db.item.update({
    where: { id: itemId },
    data: remaining > 0 ? { quantity: remaining } : { status: "SOLD", soldAt: sale.soldAt ?? new Date(), quantity: 0 },
  });

  const soldListing = item.listings.find((l) => l.marketplace === sale.marketplace);
  if (soldListing) await db.listing.update({ where: { id: soldListing.id }, data: { status: "SOLD" } });

  if (remaining <= 0) {
    for (const listing of item.listings) {
      if (listing.marketplace === sale.marketplace) continue;
      await delistListing(userId, listing.id, "sold_elsewhere");
    }
  }
  return created;
}
