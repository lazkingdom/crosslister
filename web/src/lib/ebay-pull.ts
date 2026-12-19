import "server-only";
import type { Item, ItemImage, Listing, MarketplaceAccount, Prisma } from "@prisma/client";
import { db } from "./db";
import { ebaySnapshot } from "./crosslist";
import { downloadEbayPhoto, fieldsFromSpecifics } from "./ebay-import";
import { readImage, saveImage } from "./storage";
import sharp from "sharp";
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

  // Photos. eBay gives photos new addresses when it re-stores them, so compare what they look like:
  // photos that match ones the item already has keep the item's own file (and its original/touch-ups).
  let seen = now;
  if (!same(now.pictures, before.pictures) && now.pictures.length) {
    try {
      const result = await matchEbayPhotos(item.images, now.pictures);
      if (result.changed) {
        const old = item.images.map((i) => i.fileName);
        await db.itemImage.deleteMany({ where: { itemId: item.id } });
        await db.itemImage.createMany({ data: result.files.map((fileName, position) => ({ itemId: item.id, fileName, position })) });
        for (const f of old) {
          if (!result.files.includes(f) && !(await db.itemImage.findFirst({ where: { fileName: f } }))) {
            await db.storedImage.deleteMany({ where: { fileName: f } });
          }
        }
        changed.push("photos");
      }
    } catch {
      seen = { ...now, pictures: before.pictures }; // try again next time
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

/** 64-bit "difference hash": nearly the same for the same photo after resizing or re-compressing. */
async function photoHash(data: Buffer): Promise<Uint8Array> {
  const px = await sharp(data).rotate().greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
  const bits = new Uint8Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits[y * 8 + x] = px[y * 9 + x] > px[y * 9 + x + 1] ? 1 : 0;
  return bits;
}
const distance = (a: Uint8Array, b: Uint8Array) => a.reduce((n, v, i) => n + (v === b[i] ? 0 : 1), 0);
const SAME_PHOTO = 10; // bits out of 64

/** Work out the item's photo list from eBay's, reusing the item's own files for photos it already has. */
export async function matchEbayPhotos(current: ItemImage[], urls: string[]) {
  const mine: { fileName: string; hashes: Uint8Array[] }[] = [];
  for (const img of [...current].sort((a, b) => a.position - b.position)) {
    try {
      const hashes = [await photoHash((await readImage(img.fileName)).data)];
      // A photo touched up after it went to eBay still matches eBay's (older) copy through its original.
      const stored = await db.storedImage.findUnique({ where: { fileName: img.fileName }, select: { originalData: true } });
      if (stored?.originalData) {
        const h = await photoHash(Buffer.from(stored.originalData)).catch(() => null);
        if (h) hashes.push(h);
      }
      mine.push({ fileName: img.fileName, hashes });
    } catch {
      /* unreadable photo: it just won't be matched */
    }
  }
  const used = new Set<string>();
  const files: string[] = [];
  for (const url of urls) {
    const data = await downloadEbayPhoto(url);
    const hash = await photoHash(data);
    const match = mine.find((m) => !used.has(m.fileName) && m.hashes.some((h) => distance(h, hash) <= SAME_PHOTO));
    if (match) {
      used.add(match.fileName);
      files.push(match.fileName);
    } else {
      files.push(await saveImage(new File([new Uint8Array(data)], "ebay.jpg", { type: "image/jpeg" })));
    }
  }
  const ordered = [...current].sort((a, b) => a.position - b.position).map((i) => i.fileName);
  return { files, changed: files.join() !== ordered.join() };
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
