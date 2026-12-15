import "server-only";
import type { ItemCondition, MarketplaceAccount } from "@prisma/client";
import { XMLParser } from "fast-xml-parser";
import { accessToken, EbayError } from "./ebay";

// eBay's Trading API (XML). Used for listings created on eBay's own site, which the
// newer Inventory API can't see: importing them, and ending them when they sell elsewhere.
const isProd = process.env.EBAY_ENV === "production";
const TRADING = isProd ? "https://api.ebay.com/ws/api.dll" : "https://api.sandbox.ebay.com/ws/api.dll";

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false, // keep everything as text; IDs must not turn into numbers
  isArray: (name) => ["Item", "PictureURL", "NameValueList", "Errors"].includes(name),
});

// eBay XML is loosely shaped; fields are read defensively below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Xml = Record<string, any>;

const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

async function trading<T>(account: MarketplaceAccount, call: string, inner: string): Promise<T> {
  const token = await accessToken(account);
  const res = await fetch(TRADING, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml",
      "X-EBAY-API-CALL-NAME": call,
      "X-EBAY-API-SITEID": "0",
      "X-EBAY-API-COMPATIBILITY-LEVEL": "1225",
      "X-EBAY-API-IAF-TOKEN": token,
    },
    body: `<?xml version="1.0" encoding="utf-8"?><${call}Request xmlns="urn:ebay:apis:eBLBaseComponents">${inner}</${call}Request>`,
  });
  const text = await res.text();
  const doc = parser.parse(text)?.[`${call}Response`];
  if (!doc) throw new EbayError(`eBay ${call} failed (${res.status})`, res.status);
  if (doc.Ack === "Failure") {
    const errors = (doc.Errors ?? []) as { LongMessage?: string; ShortMessage?: string; ErrorCode?: string }[];
    throw new EbayError(errors.map((e) => e.LongMessage || e.ShortMessage).join("; ") || `eBay ${call} failed`, res.status, {
      codes: errors.map((e) => e.ErrorCode),
    });
  }
  return doc as T;
}

export type ActiveEbayListing = { itemId: string; title: string; price: number; quantity: number; image?: string; url?: string; sku?: string };

/** All active fixed-price/auction listings on the seller's eBay account. */
export async function listActiveEbayListings(account: MarketplaceAccount): Promise<ActiveEbayListing[]> {
  const out: ActiveEbayListing[] = [];
  for (let page = 1; page <= 25; page++) {
    const doc = await trading<{
      ActiveList?: { ItemArray?: { Item?: Xml[] }; PaginationResult?: { TotalNumberOfPages?: string } };
    }>(
      account,
      "GetMyeBaySelling",
      `<ActiveList><Include>true</Include><Pagination><EntriesPerPage>200</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination></ActiveList>`,
    );
    for (const it of doc.ActiveList?.ItemArray?.Item ?? []) {
      out.push({
        itemId: String(it.ItemID),
        title: String(it.Title ?? ""),
        price: Number(it.BuyItNowPrice ?? it.SellingStatus?.CurrentPrice ?? 0) || Number(it.SellingStatus?.CurrentPrice ?? 0),
        quantity: Number(it.QuantityAvailable ?? it.Quantity ?? 1) || 1,
        image: it.PictureDetails?.GalleryURL ? String(it.PictureDetails.GalleryURL) : undefined,
        url: it.ListingDetails?.ViewItemURL ? String(it.ListingDetails.ViewItemURL) : undefined,
        sku: it.SKU ? String(it.SKU) : undefined,
      });
    }
    const pages = Number(doc.ActiveList?.PaginationResult?.TotalNumberOfPages ?? 1);
    if (page >= pages) break;
  }
  return out;
}

const CONDITION_FROM_EBAY: Record<string, ItemCondition> = {
  "1000": "NEW_WITH_TAGS",
  "1500": "NEW_WITHOUT_TAGS",
  "1750": "NEW_WITHOUT_TAGS",
  "2750": "LIKE_NEW",
  "2990": "LIKE_NEW",
  "4000": "LIKE_NEW",
  "3000": "GOOD",
  "5000": "GOOD",
  "3010": "FAIR",
  "6000": "FAIR",
};

/** Turns an eBay HTML description into plain text with paragraphs and bullet points. */
export function htmlToText(html: string) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/li>/gi, "")
    .replace(/<\/(p|div|h[1-6]|tr|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type EbayListingDetail = {
  itemId: string;
  title: string;
  description: string;
  sku?: string;
  price: number;
  quantity: number;
  condition: ItemCondition;
  conditionNote?: string;
  categoryId?: string;
  categoryName?: string;
  pictures: string[];
  specifics: Record<string, string>;
  url?: string;
  weightLb?: number;
  weightOz?: number;
  lengthIn?: number;
  widthIn?: number;
  heightIn?: number;
};

/** Full details of one listing: photos, description, item specifics, package. */
export async function getEbayListing(account: MarketplaceAccount, itemId: string): Promise<EbayListingDetail> {
  const doc = await trading<{ Item?: Xml[] }>(
    account,
    "GetItem",
    `<ItemID>${esc(itemId)}</ItemID><DetailLevel>ReturnAll</DetailLevel><IncludeItemSpecifics>true</IncludeItemSpecifics>`,
  );
  const it = doc.Item?.[0];
  if (!it) throw new EbayError(`eBay listing ${itemId} not found`);
  const specifics: Record<string, string> = {};
  for (const nv of it.ItemSpecifics?.NameValueList ?? []) {
    const v = Array.isArray(nv.Value) ? nv.Value.join(", ") : String(nv.Value ?? "");
    if (nv.Name && v) specifics[String(nv.Name)] = v;
  }
  const pkg = it.ShippingPackageDetails ?? {};
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const sold = Number(it.SellingStatus?.QuantitySold ?? 0) || 0;
  return {
    itemId: String(it.ItemID),
    title: String(it.Title ?? ""),
    description: htmlToText(String(it.Description ?? "")),
    sku: it.SKU ? String(it.SKU) : undefined,
    price: Number(it.BuyItNowPrice) || Number(it.StartPrice) || Number(it.SellingStatus?.CurrentPrice) || 0,
    quantity: Math.max(1, (Number(it.Quantity ?? 1) || 1) - sold),
    condition: CONDITION_FROM_EBAY[String(it.ConditionID ?? "")] ?? "GOOD",
    conditionNote: it.ConditionDescription ? String(it.ConditionDescription) : undefined,
    categoryId: it.PrimaryCategory?.CategoryID ? String(it.PrimaryCategory.CategoryID) : undefined,
    categoryName: it.PrimaryCategory?.CategoryName ? String(it.PrimaryCategory.CategoryName).split(":").join(" > ") : undefined,
    pictures: (it.PictureDetails?.PictureURL ?? []).map(String).slice(0, 24),
    specifics,
    url: it.ListingDetails?.ViewItemURL ? String(it.ListingDetails.ViewItemURL) : undefined,
    weightLb: num(pkg.WeightMajor),
    weightOz: num(pkg.WeightMinor),
    lengthIn: num(pkg.PackageLength),
    widthIn: num(pkg.PackageWidth),
    heightIn: num(pkg.PackageDepth),
  };
}

/** End a listing that was created on eBay's own site (the item sold somewhere else). */
export async function endEbayListing(account: MarketplaceAccount, itemId: string) {
  try {
    await trading(account, "EndItem", `<ItemID>${esc(itemId)}</ItemID><EndingReason>NotAvailable</EndingReason>`);
  } catch (e) {
    // 1047 = already ended; treat as done.
    const codes = (e instanceof EbayError && (e.body as { codes?: string[] })?.codes) || [];
    if (codes.includes("1047") || /already been closed|has ended/i.test(String((e as Error).message))) return;
    throw e;
  }
}
