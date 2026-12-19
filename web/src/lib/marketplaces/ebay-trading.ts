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

export type ActiveEbayListing = { itemId: string; title: string; price: number; quantity: number; image?: string; url?: string; sku?: string; startTime?: string };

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
        startTime: it.ListingDetails?.StartTime ? String(it.ListingDetails.StartTime) : undefined,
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
  /** "Active" while it's for sale; "Completed" or "Ended" afterwards. */
  listingStatus?: string;
  quantitySold: number;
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
    listingStatus: it.SellingStatus?.ListingStatus ? String(it.SellingStatus.ListingStatus) : undefined,
    quantitySold: sold,
  };
}

/** Item numbers of the seller's listings changed on eBay between two times (at most 48 hours apart). */
export async function listChangedEbayListings(account: MarketplaceAccount, from: Date, to: Date): Promise<string[]> {
  const doc = await trading<{ ItemArray?: { Item?: Xml[] } }>(
    account,
    "GetSellerEvents",
    `<ModTimeFrom>${from.toISOString()}</ModTimeFrom><ModTimeTo>${to.toISOString()}</ModTimeTo><DetailLevel>ReturnAll</DetailLevel>`,
  );
  return [...new Set((doc.ItemArray?.Item ?? []).map((it) => String(it.ItemID)).filter(Boolean))];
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

/** Plain text (as Crosslister stores descriptions) to simple HTML for eBay. */
export function textToHtml(text: string) {
  const escape = (t: string) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  return text
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split("\n");
      if (lines.every((l) => /^\s*[•\-*]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${escape(l.replace(/^\s*[•\-*]\s+/, ""))}</li>`).join("")}</ul>`;
      }
      return `<p>${lines.map(escape).join("<br>")}</p>`;
    })
    .join("");
}

export type EbayRevision = {
  title?: string;
  description?: string;
  priceCents?: number;
  /** Number available now (eBay wants available + already sold; worked out here). */
  quantity?: number;
  pictures?: string[];
  specifics?: Record<string, string>;
};

/** Update a listing created on eBay's site. Only the fields given are changed. */
export async function reviseEbayListing(account: MarketplaceAccount, itemId: string, r: EbayRevision) {
  const parts: string[] = [`<ItemID>${esc(itemId)}</ItemID>`];
  if (r.title !== undefined) parts.push(`<Title>${esc(r.title.slice(0, 80))}</Title>`);
  if (r.description !== undefined) {
    parts.push(`<Description><![CDATA[${textToHtml(r.description).replace(/]]>/g, "]]&gt;")}]]></Description>`);
  }
  if (r.priceCents !== undefined) parts.push(`<StartPrice>${(r.priceCents / 100).toFixed(2)}</StartPrice>`);
  if (r.quantity !== undefined) {
    const doc = await trading<{ Item?: Xml[] }>(account, "GetItem", `<ItemID>${esc(itemId)}</ItemID>`);
    const sold = Number(doc.Item?.[0]?.SellingStatus?.QuantitySold ?? 0) || 0;
    parts.push(`<Quantity>${r.quantity + sold}</Quantity>`);
  }
  if (r.pictures !== undefined && r.pictures.length) {
    parts.push(`<PictureDetails>${r.pictures.slice(0, 24).map((u) => `<PictureURL>${esc(u)}</PictureURL>`).join("")}</PictureDetails>`);
  }
  if (r.specifics !== undefined) {
    const list = Object.entries(r.specifics)
      .filter(([, v]) => v)
      .map(([k, v]) => {
        const values = String(v).split(",").map((x) => x.trim()).filter(Boolean);
        return `<NameValueList><Name>${esc(k)}</Name>${values.map((x) => `<Value>${esc(x)}</Value>`).join("")}</NameValueList>`;
      });
    parts.push(`<ItemSpecifics>${list.join("")}</ItemSpecifics>`);
  }
  if (parts.length === 1) return;
  await trading(account, "ReviseItem", `<Item>${parts.join("")}</Item>`);
}

/** What an eBay listing looked like when Crosslister last read it; used to spot edits made on eBay. */
export type EbaySeen = {
  title: string;
  description: string;
  conditionNote: string;
  priceCents: number;
  quantity: number;
  sold: number;
  condition: string;
  categoryId: string;
  pictures: string[];
  specifics: Record<string, string>;
};

export function ebaySeenOf(d: EbayListingDetail): EbaySeen {
  return {
    title: d.title,
    description: d.description,
    conditionNote: d.conditionNote ?? "",
    priceCents: Math.round(d.price * 100),
    quantity: d.quantity,
    sold: d.quantitySold,
    condition: d.condition,
    categoryId: d.categoryId ?? "",
    pictures: d.pictures,
    specifics: d.specifics,
  };
}
