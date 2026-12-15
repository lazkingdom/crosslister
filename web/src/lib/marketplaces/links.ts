import type { Marketplace } from "@prisma/client";

/** How each site's listing links look. The second capture group is the listing's ID on that site. */
const PATTERNS: Record<Marketplace, RegExp> = {
  EBAY: /^https?:\/\/(www\.)?ebay\.[a-z.]+\/itm\/(?:[^/?#]+\/)?(\d{9,})/i,
  POSHMARK: /^https?:\/\/(www\.)?poshmark\.[a-z.]+\/listing\/(?:[^/?#]*-)?([a-f0-9]{24})/i,
  MERCARI: /^https?:\/\/(www\.)?mercari\.com\/(?:us\/)?item\/(m\d+)/i,
  DEPOP: /^https?:\/\/(www\.)?depop\.com\/products\/(?!create|edit)([^/?#]+)/i,
  FACEBOOK: /^https?:\/\/(www\.|web\.|m\.)?facebook\.com\/marketplace\/item\/(\d+)/i,
  VINTED: /^https?:\/\/(www\.)?vinted\.[a-z.]+\/items\/(\d+)/i,
  GRAILED: /^https?:\/\/(www\.)?grailed\.com\/listings\/(\d+)/i,
  ETSY: /^https?:\/\/(www\.)?etsy\.com\/(?:[a-z-]+\/)?listing\/(\d+)/i,
};

const EXAMPLES: Record<Marketplace, string> = {
  EBAY: "https://www.ebay.com/itm/123456789012",
  POSHMARK: "https://poshmark.com/listing/Your-Item-Title-64f1c2ab9e1d3f0012345678",
  MERCARI: "https://www.mercari.com/us/item/m12345678901/",
  DEPOP: "https://www.depop.com/products/yourshop-item-name/",
  FACEBOOK: "https://www.facebook.com/marketplace/item/123456789012345/",
  VINTED: "https://www.vinted.com/items/1234567890",
  GRAILED: "https://www.grailed.com/listings/12345678",
  ETSY: "https://www.etsy.com/listing/1234567890/",
};

export function parseListingLink(marketplace: Marketplace, raw: string) {
  // People often copy a whole "Check out my listing… https://…" share message; take the link out of it.
  const url = raw.match(/https?:\/\/\S+/)?.[0] ?? raw.trim();
  const m = url.match(PATTERNS[marketplace]);
  if (!m) return null;
  return { externalId: m[2], url: url.split(/[?#]/)[0] };
}

export const exampleLink = (marketplace: Marketplace) => EXAMPLES[marketplace];
