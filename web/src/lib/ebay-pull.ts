import "server-only";
import type { Item, ItemImage, Listing, MarketplaceAccount, Prisma } from "@prisma/client";
import { db } from "./db";
import { ebaySnapshot } from "./crosslist";
import { copyPhoto, fieldsFromSpecifics } from "./ebay-import";
import {
  ebaySeenOf,
  getEbayListing,
  listChangedEbayListings,
  type EbayListingDetail,
  type EbaySeen,
} from "./marketplaces/ebay-trading";

// Copies edits made directly on eBay (title, price, description, photos, item specifics…)
// into the Crosslister item, so both stay the same.

type ListingWithItem = Listing & { item: Item & { images: ItemImage[] } };
type Meta = { ebaySeen?: EbaySeen; pushed?: unknown; imported?: boolean } & Record<string, unknown>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const withNote = (description: string, note: string) =>
  [description, note ? `Condition notes: ${note}` : ""].filter(Boolean).join("\n\n");

/** Read the listing on eBay and remember it, so a later edit made on eBay can be told apart. */
export async function rememberEbayState(account: MarketplaceAccount, listingId: string) {
  const listing = await db.listing.findUnique({ where: { id: listingId } });
  if (!listing?.externalId) return;
  const d = await getEbayListing(account, listing.externalId);
  const meta = (listing.meta ?? {}) as Meta;
  await db.listing.update({ where: { id: listing.id }, data: { meta: { ...meta, ebaySeen: ebaySeenOf(d) } as Prisma.InputJsonValue } });
}

/** Apply what changed on eBay since we last looked. Returns the names of the fields that changed. */
export async function applyEbayChanges(listing: ListingWithItem, d: EbayListingDetail): Promise<string[]> {
  const { item } = listing;
  const meta = (listing.meta ?? {}) as Meta;
  const now = ebaySeenOf(d);

  // Ended on eBay without selling (sales are handled by the sale check).
  if (d.listingStatus && d.listingStatus !== "Active") {
    if (d.quantitySold === 0 && listing.status === "LISTED") {
      await db.listing.update({
        where: { id: listing.id },
        data: { status: "DELISTED", delistedAt: new Date(), error: "Ended on eBay", meta: { ...meta, ebaySeen: now } as Prisma.InputJsonValue },
      });
      return ["ended"];
    }
    return [];
  }

  // First look at this listing: title and price are compared with the item; the rest is just remembered.
  const before: EbaySeen = meta.ebaySeen ?? { ...now, title: item.title, priceCents: item.priceCents };

  const data: Prisma.ItemUpdateInput = {};
  const changed: string[] = [];
  const attrs = { ...((item.attributes ?? {}) as Record<string, unknown>) };
  let attrsChanged = false;

  if (now.title !== before.title && now.title !== item.title) {
    data.title = now.title.slice(0, 120);
    changed.push("title");
  }
  if (now.priceCents !== before.priceCents && now.priceCents !== item.priceCents) {
    data.priceCents = now.priceCents;
    changed.push("price");
  }
  // When the number available drops because something sold, the sale check updates it instead.
  if (now.quantity !== before.quantity && now.sold === before.sold && now.quantity !== item.quantity) {
    data.quantity = now.quantity;
    changed.push("quantity");
  }
  if ((now.description !== before.description || now.conditionNote !== before.conditionNote) && now.description.trim()) {
    const text = withNote(now.description, now.conditionNote);
    if (text !== item.description) {
      data.description = text;
      changed.push("description");
    }
  }
  if (now.condition !== before.condition && now.condition !== item.condition) {
    data.condition = now.condition as Item["condition"];
    changed.push("condition");
  }
  if (now.categoryId !== before.categoryId && d.categoryId) {
    attrs.ebayCategoryId = d.categoryId;
    if (d.categoryName) attrs.ebayCategoryName = d.categoryName;
    data.category = d.categoryName ?? item.category;
    attrsChanged = true;
    changed.push("category");
  }
  if (!same(now.specifics, before.specifics)) {
    const f = fieldsFromSpecifics(now.specifics);
    data.brand = f.brand;
    data.size = f.size;
    data.color = f.color;
    attrs.ebayAspects = f.ebayAspects;
    if (f.material) attrs.material = f.material;
    else delete attrs.material;
    if (f.style) attrs.style = f.style;
    else delete attrs.style;
    attrsChanged = true;
    changed.push("item specifics");
  }
  if (attrsChanged) data.attributes = attrs as Prisma.InputJsonValue;

  // Photos: copy eBay's set in order and replace the item's photos.
  let seen = now;
  if (!same(now.pictures, before.pictures) && now.pictures.length) {
    const files: string[] = [];
    try {
      for (const url of now.pictures) files.push(await copyPhoto(url));
    } catch {
      files.length = 0;
      seen = { ...now, pictures: before.pictures }; // try again next time
    }
    if (files.length) {
      const old = item.images.map((i) => i.fileName);
      await db.itemImage.deleteMany({ where: { itemId: item.id } });
      await db.itemImage.createMany({ data: files.map((fileName, position) => ({ itemId: item.id, fileName, position })) });
      for (const f of old) {
        if (!(await db.itemImage.findFirst({ where: { fileName: f } }))) await db.storedImage.deleteMany({ where: { fileName: f } });
      }
      changed.push("photos");
    }
  }

  const updated = await db.item.update({ where: { id: item.id }, data, include: { images: true } });
  await db.listing.update({
    where: { id: listing.id },
    data: {
      priceCents: updated.priceCents,
      url: d.url ?? listing.url,
      // Crosslister's record of what eBay has matches the item again, so nothing is sent back.
      meta: { ...meta, ebaySeen: seen, ...(meta.pushed ? { pushed: ebaySnapshot(updated) } : {}) } as Prisma.InputJsonValue,
    },
  });
  return changed;
}

const BASELINES_PER_RUN = 20;

/** Copy edits made on eBay into Crosslister for every connected account (or one user's). */
export async function pullEbayEdits(userId?: string) {
  const accounts = await db.marketplaceAccount.findMany({
    where: { marketplace: "EBAY", refreshToken: { not: null }, ...(userId ? { userId } : {}) },
  });
  const summary = { accounts: accounts.length, updated: 0, changes: [] as string[], errors: [] as string[] };
  for (const account of accounts) {
    try {
      const to = new Date();
      const earliest = new Date(to.getTime() - 47 * 3600 * 1000); // eBay allows up to 48 hours
      const last = account.lastEditSyncAt ?? new Date(to.getTime() - 2 * 3600 * 1000);
      const from = new Date(Math.max(last.getTime() - 5 * 60 * 1000, earliest.getTime())); // small overlap
      const ids = await listChangedEbayListings(account, from, to);

      const listings = await db.listing.findMany({
        where: { marketplace: "EBAY", status: "LISTED", externalId: { not: null }, item: { userId: account.userId } },
        include: { item: { include: { images: true } } },
      });
      const changedIds = new Set(ids);
      const toCheck = listings.filter((l) => changedIds.has(l.externalId!));
      // Listings we've never read from eBay get remembered a few at a time.
      const unseen = listings.filter((l) => !changedIds.has(l.externalId!) && !(l.meta as Meta)?.ebaySeen).slice(0, BASELINES_PER_RUN);

      for (const l of toCheck) {
        const d = await getEbayListing(account, l.externalId!);
        const fields = await applyEbayChanges(l, d);
        if (fields.length) {
          summary.updated++;
          summary.changes.push(`${l.item.title}: ${fields.join(", ")}`);
        }
      }
      for (const l of unseen) {
        await rememberEbayState(account, l.id).catch(() => {});
      }
      await db.marketplaceAccount.update({ where: { id: account.id }, data: { lastEditSyncAt: to } });
    } catch (e) {
      summary.errors.push(`${account.userId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return summary;
}
