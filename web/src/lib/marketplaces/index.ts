import type { Marketplace, ItemCondition } from "@prisma/client";

export type MarketplaceInfo = {
  id: Marketplace;
  name: string;
  /** "api": posted by the server through an official API. "extension": posted by the browser extension. */
  mode: "api" | "extension";
  /** false = shown as "coming soon" */
  supported: boolean;
  color: string;
};

export const MARKETPLACES: MarketplaceInfo[] = [
  { id: "EBAY", name: "eBay", mode: "api", supported: true, color: "#0064d2" },
  { id: "POSHMARK", name: "Poshmark", mode: "extension", supported: true, color: "#7f0353" },
  { id: "MERCARI", name: "Mercari", mode: "extension", supported: true, color: "#4dc9ff" },
  { id: "DEPOP", name: "Depop", mode: "extension", supported: true, color: "#ff2300" },
  { id: "ETSY", name: "Etsy", mode: "extension", supported: true, color: "#f1641e" },
  { id: "FACEBOOK", name: "Facebook Marketplace", mode: "extension", supported: true, color: "#1877f2" },
  { id: "VINTED", name: "Vinted", mode: "extension", supported: true, color: "#09b1ba" },
  { id: "GRAILED", name: "Grailed", mode: "extension", supported: true, color: "#000000" },
];

export const marketplaceInfo = (id: Marketplace) => MARKETPLACES.find((m) => m.id === id)!;

export const CONDITIONS: { id: ItemCondition; label: string }[] = [
  { id: "NEW_WITH_TAGS", label: "New with tags" },
  { id: "NEW_WITHOUT_TAGS", label: "New without tags" },
  { id: "LIKE_NEW", label: "Like new" },
  { id: "GOOD", label: "Good" },
  { id: "FAIR", label: "Fair" },
];

export const conditionLabel = (c: ItemCondition) => CONDITIONS.find((x) => x.id === c)?.label ?? c;
