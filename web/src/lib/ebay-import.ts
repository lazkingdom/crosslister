import "server-only";
import { randomBytes } from "crypto";
import type { MarketplaceAccount } from "@prisma/client";
import { db } from "./db";
import { saveImage, shrinkPhoto } from "./storage";
import { getEbayListing } from "./marketplaces/ebay-trading";
import { ebaySnapshot } from "./crosslist";

/** Download a listing photo from eBay and store it like an uploaded photo. */
async function copyPhoto(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo ${res.status}`);
  const original = Buffer.from(await res.arrayBuffer());
  // eBay serves full-size originals; store them at the same size as phone uploads.
  const small = await shrinkPhoto(original);
  return saveImage(new File([new Uint8Array(small)], "ebay.jpg", { type: "image/jpeg" }));
}

/**
 * Copy one active eBay listing into Crosslister as an item that is already listed on eBay,
 * so it can be crosslisted and is delisted everywhere when it sells. Safe to repeat.
 */
export async function importEbayListing(userId: string, account: MarketplaceAccount, ebayItemId: string) {
  const existing = await db.listing.findFirst({
    where: { marketplace: "EBAY", externalId: ebayItemId, item: { userId } },
    include: { item: true },
  });
  if (existing) return { itemId: existing.itemId, title: existing.item.title, skipped: true, photoErrors: 0 };

  const d = await getEbayListing(account, ebayItemId);

  let photoErrors = 0;
  const photos: string[] = [];
  for (const url of d.pictures) {
    try {
      photos.push(await copyPhoto(url));
    } catch {
      photoErrors++;
    }
  }

  const skuTaken = d.sku && (await db.item.findFirst({ where: { userId, sku: d.sku } }));
  const sku = d.sku && !skuTaken ? d.sku.slice(0, 50) : `CL-${randomBytes(4).toString("hex").toUpperCase()}`;
  const spec = d.specifics;
  const pick = (...names: string[]) => names.map((n) => spec[n]).find(Boolean) ?? null;

  // Brand, size, color, material and style live in the item's own fields (so editing them
  // updates eBay too); the other item specifics are kept as eBay details.
  const brand = pick("Brand");
  const size = pick("Size", "US Shoe Size", "Size (Men's)", "Size (Women's)");
  const color = pick("Color", "Colour");
  const ebayAspects = { ...spec };
  for (const [k, v] of [["Brand", brand], ["Size", size], ["Color", color]] as const) {
    if (v && ebayAspects[k] === v) delete ebayAspects[k];
  }
  if (ebayAspects.Material && ebayAspects.Material === pick("Material")) delete ebayAspects.Material;
  if (ebayAspects.Style && ebayAspects.Style === pick("Style")) delete ebayAspects.Style;
  const attributes: Record<string, string | number | Record<string, string>> = { ebayAspects };
  if (d.categoryId) attributes.ebayCategoryId = d.categoryId;
  if (d.categoryName) attributes.ebayCategoryName = d.categoryName;
  const material = pick("Material", "Outer Shell Material", "Fabric Type");
  const style = pick("Style");
  if (material) attributes.material = material;
  if (style) attributes.style = style;
  for (const k of ["weightLb", "weightOz", "lengthIn", "widthIn", "heightIn"] as const) {
    if (d[k]) attributes[k] = d[k]!;
  }

  const description = [d.description, d.conditionNote ? `Condition notes: ${d.conditionNote}` : ""].filter(Boolean).join("\n\n");
  const item = await db.item.create({
    data: {
      userId,
      sku,
      title: d.title.slice(0, 120),
      description,
      brand,
      size,
      color,
      category: d.categoryName ?? null,
      condition: d.condition,
      priceCents: Math.round(d.price * 100),
      quantity: d.quantity,
      status: "ACTIVE",
      attributes,
      images: { create: photos.map((fileName, position) => ({ fileName, position })) },
      listings: {
        create: {
          marketplace: "EBAY",
          status: "LISTED",
          externalId: d.itemId,
          url: d.url ?? null,
          priceCents: Math.round(d.price * 100),
          listedAt: new Date(),
          meta: { imported: true },
        },
      },
    },
  });
  // Remember what eBay has now, so later edits only send the fields that changed.
  const full = await db.item.findUniqueOrThrow({ where: { id: item.id }, include: { images: true, listings: true } });
  const listing = full.listings[0];
  await db.listing.update({
    where: { id: listing.id },
    data: { meta: { imported: true, pushed: ebaySnapshot(full) } },
  });
  return { itemId: item.id, title: item.title, skipped: false, photoErrors };
}
