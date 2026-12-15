import "server-only";
import { randomBytes } from "crypto";
import type { MarketplaceAccount } from "@prisma/client";
import { db } from "./db";
import { saveImage } from "./storage";
import { getEbayListing } from "./marketplaces/ebay-trading";

/** Download a listing photo from eBay and store it like an uploaded photo. */
async function copyPhoto(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo ${res.status}`);
  const type = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0];
  const bytes = new Uint8Array(await res.arrayBuffer());
  return saveImage(new File([bytes], `ebay.${type.split("/")[1] ?? "jpg"}`, { type }));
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

  const attributes: Record<string, string | number | Record<string, string>> = { ebayAspects: spec };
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
      brand: pick("Brand"),
      size: pick("Size", "US Shoe Size", "Size (Men's)", "Size (Women's)"),
      color: pick("Color", "Colour"),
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
  return { itemId: item.id, title: item.title, skipped: false, photoErrors };
}
