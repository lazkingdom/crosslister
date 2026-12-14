import "server-only";
import type { Item, ItemCondition, ItemImage, MarketplaceAccount } from "@prisma/client";
import { db } from "../db";
import { imageUrl } from "../storage";

/**
 * eBay integration using eBay's official REST APIs:
 *  - OAuth (authorization code grant) for user consent
 *  - Sell Inventory API to create / publish / withdraw listings
 *  - Sell Account API for business policies
 *  - Sell Fulfillment API to detect sales
 *  - Commerce Taxonomy API for category suggestions
 */

const isProd = process.env.EBAY_ENV === "production";
const API = isProd ? "https://api.ebay.com" : "https://api.sandbox.ebay.com";
const AUTH = isProd ? "https://auth.ebay.com" : "https://auth.sandbox.ebay.com";
const IDENTITY_API = isProd ? "https://apiz.ebay.com" : "https://apiz.sandbox.ebay.com";
const MARKETPLACE_ID = "EBAY_US";

const SCOPES = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
  "https://api.ebay.com/oauth/api_scope/sell.fulfillment",
  "https://api.ebay.com/oauth/api_scope/commerce.identity.readonly",
];

export type EbaySettings = {
  fulfillmentPolicyId?: string;
  paymentPolicyId?: string;
  returnPolicyId?: string;
  merchantLocationKey?: string;
  postalCode?: string;
  country?: string;
  policies?: {
    fulfillment: { id: string; name: string }[];
    payment: { id: string; name: string }[];
    return: { id: string; name: string }[];
  };
};

export class EbayError extends Error {
  constructor(message: string, public status?: number, public body?: unknown) {
    super(message);
  }
}

export function ebayConfigured() {
  return Boolean(process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET && process.env.EBAY_RUNAME);
}

const basicAuth = () =>
  "Basic " + Buffer.from(`${process.env.EBAY_CLIENT_ID}:${process.env.EBAY_CLIENT_SECRET}`).toString("base64");

export function ebayAuthorizeUrl(state: string) {
  const params = new URLSearchParams({
    client_id: process.env.EBAY_CLIENT_ID!,
    redirect_uri: process.env.EBAY_RUNAME!,
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
  });
  return `${AUTH}/oauth2/authorize?${params}`;
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch(`${API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: basicAuth(), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const json = await res.json();
  if (!res.ok) throw new EbayError(json.error_description ?? "eBay token request failed", res.status, json);
  return json as { access_token: string; expires_in: number; refresh_token?: string };
}

export async function exchangeCode(userId: string, code: string) {
  const tok = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: process.env.EBAY_RUNAME! });
  const account = await db.marketplaceAccount.upsert({
    where: { userId_marketplace: { userId, marketplace: "EBAY" } },
    create: {
      userId,
      marketplace: "EBAY",
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token,
      expiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000),
    },
    update: {
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token,
      expiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000),
    },
  });
  // Remember which eBay user this is (needed to honor eBay account-deletion notices).
  try {
    const res = await fetch(`${IDENTITY_API}/commerce/identity/v1/user/`, {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    if (res.ok) {
      const me = (await res.json()) as { userId?: string; username?: string };
      await db.marketplaceAccount.update({
        where: { id: account.id },
        data: { externalUserId: me.userId ?? null, username: me.username ?? null },
      });
    }
  } catch (e) {
    console.warn("Could not load eBay user identity", e);
  }
  // Load the seller's business policies so they can pick defaults.
  try {
    await refreshPolicies(account);
  } catch (e) {
    console.warn("Could not load eBay business policies", e);
  }
  return account;
}

async function accessToken(account: MarketplaceAccount) {
  if (account.accessToken && account.expiresAt && account.expiresAt > new Date()) return account.accessToken;
  if (!account.refreshToken) throw new EbayError("eBay is not connected. Reconnect it on the Connections page.");
  const tok = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: account.refreshToken,
    scope: SCOPES.join(" "),
  });
  await db.marketplaceAccount.update({
    where: { id: account.id },
    data: { accessToken: tok.access_token, expiresAt: new Date(Date.now() + (tok.expires_in - 60) * 1000) },
  });
  return tok.access_token;
}

async function ebayFetch<T = unknown>(account: MarketplaceAccount, path: string, init: RequestInit = {}) {
  const token = await accessToken(account);
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Content-Language": "en-US",
      "Accept-Language": "en-US",
      "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE_ID,
      ...(init.headers ?? {}),
    },
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const json = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const msg = json?.errors?.map((e: { message?: string; longMessage?: string }) => e.longMessage ?? e.message).join("; ");
    throw new EbayError(msg || `eBay API error ${res.status}`, res.status, json);
  }
  return json as T;
}

export async function getEbayAccount(userId: string) {
  return db.marketplaceAccount.findUnique({ where: { userId_marketplace: { userId, marketplace: "EBAY" } } });
}

export async function refreshPolicies(account: MarketplaceAccount) {
  type P = { name: string; fulfillmentPolicyId?: string; paymentPolicyId?: string; returnPolicyId?: string };
  const q = `?marketplace_id=${MARKETPLACE_ID}`;
  const [f, p, r] = await Promise.all([
    ebayFetch<{ fulfillmentPolicies?: P[] }>(account, `/sell/account/v1/fulfillment_policy${q}`),
    ebayFetch<{ paymentPolicies?: P[] }>(account, `/sell/account/v1/payment_policy${q}`),
    ebayFetch<{ returnPolicies?: P[] }>(account, `/sell/account/v1/return_policy${q}`),
  ]);
  const policies = {
    fulfillment: (f.fulfillmentPolicies ?? []).map((x) => ({ id: x.fulfillmentPolicyId!, name: x.name })),
    payment: (p.paymentPolicies ?? []).map((x) => ({ id: x.paymentPolicyId!, name: x.name })),
    return: (r.returnPolicies ?? []).map((x) => ({ id: x.returnPolicyId!, name: x.name })),
  };
  const current = (account.settings ?? {}) as EbaySettings;
  const settings: EbaySettings = {
    ...current,
    policies,
    fulfillmentPolicyId: current.fulfillmentPolicyId ?? policies.fulfillment[0]?.id,
    paymentPolicyId: current.paymentPolicyId ?? policies.payment[0]?.id,
    returnPolicyId: current.returnPolicyId ?? policies.return[0]?.id,
  };
  await db.marketplaceAccount.update({ where: { id: account.id }, data: { settings } });
  return settings;
}

/** eBay requires an inventory location; create one from the seller's postal code if needed. */
async function ensureLocation(account: MarketplaceAccount, settings: EbaySettings) {
  if (settings.merchantLocationKey) return settings.merchantLocationKey;
  if (!settings.postalCode) {
    throw new EbayError("Add your ship-from ZIP code on the Connections page before posting to eBay.");
  }
  const key = "crosslister-default";
  try {
    await ebayFetch(account, `/sell/inventory/v1/location/${key}`, {
      method: "POST",
      body: JSON.stringify({
        location: { address: { postalCode: settings.postalCode, country: settings.country ?? "US" } },
        locationTypes: ["WAREHOUSE"],
        name: "Crosslister default",
        merchantLocationStatus: "ENABLED",
      }),
    });
  } catch (e) {
    // 409 = already exists, which is fine.
    if (!(e instanceof EbayError && e.status === 409)) throw e;
  }
  await db.marketplaceAccount.update({
    where: { id: account.id },
    data: { settings: { ...settings, merchantLocationKey: key } },
  });
  return key;
}

const CONDITION_MAP: Record<ItemCondition, string> = {
  NEW_WITH_TAGS: "NEW_WITH_TAGS",
  NEW_WITHOUT_TAGS: "NEW_WITHOUT_TAGS",
  LIKE_NEW: "PRE_OWNED_EXCELLENT",
  GOOD: "USED_GOOD",
  FAIR: "USED_ACCEPTABLE",
};

async function suggestCategory(account: MarketplaceAccount, query: string) {
  const res = await ebayFetch<{ categorySuggestions?: { category: { categoryId: string; categoryName: string } }[] }>(
    account,
    `/commerce/taxonomy/v1/category_tree/0/get_category_suggestions?q=${encodeURIComponent(query.slice(0, 100))}`,
  );
  const top = res.categorySuggestions?.[0]?.category;
  if (!top) throw new EbayError(`eBay could not suggest a category for "${query}". Set an eBay category ID on the item.`);
  return top.categoryId;
}

type ItemWithImages = Item & { images: ItemImage[] };

/** Create or update the eBay inventory item + offer, then publish it. Returns the eBay listing. */
export async function publishToEbay(userId: string, item: ItemWithImages, priceCents: number) {
  const account = await getEbayAccount(userId);
  if (!account) throw new EbayError("Connect your eBay account first.");
  const settings = (account.settings ?? {}) as EbaySettings;
  if (!settings.fulfillmentPolicyId || !settings.paymentPolicyId || !settings.returnPolicyId) {
    throw new EbayError(
      "eBay needs shipping, payment and return policies. Create them in eBay Seller Hub (Account > Business policies), then click Refresh policies on the Connections page.",
    );
  }
  if (item.images.length === 0) throw new EbayError("eBay requires at least one photo.");
  const merchantLocationKey = await ensureLocation(account, settings);

  const attrs = (item.attributes ?? {}) as Record<string, unknown>;
  const aspects: Record<string, string[]> = {};
  if (item.brand) aspects.Brand = [item.brand];
  if (item.size) aspects.Size = [item.size];
  if (item.color) aspects.Color = [item.color];
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "ebayCategoryId" || v === null || v === undefined || v === "") continue;
    aspects[k[0].toUpperCase() + k.slice(1)] = [String(v)];
  }

  const sku = item.sku;
  await ebayFetch(account, `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, {
    method: "PUT",
    body: JSON.stringify({
      availability: { shipToLocationAvailability: { quantity: item.quantity } },
      condition: CONDITION_MAP[item.condition],
      product: {
        title: item.title.slice(0, 80),
        description: item.description || item.title,
        aspects,
        imageUrls: item.images.slice(0, 24).map((img) => imageUrl(img.fileName, true)),
      },
    }),
  });

  const categoryId =
    (typeof attrs.ebayCategoryId === "string" && attrs.ebayCategoryId) ||
    (await suggestCategory(account, [item.brand, item.title].filter(Boolean).join(" ")));

  const offerBody = {
    sku,
    marketplaceId: MARKETPLACE_ID,
    format: "FIXED_PRICE",
    availableQuantity: item.quantity,
    categoryId,
    listingDescription: item.description || item.title,
    merchantLocationKey,
    listingPolicies: {
      fulfillmentPolicyId: settings.fulfillmentPolicyId,
      paymentPolicyId: settings.paymentPolicyId,
      returnPolicyId: settings.returnPolicyId,
    },
    pricingSummary: { price: { value: (priceCents / 100).toFixed(2), currency: "USD" } },
  };

  // Reuse an existing offer for this SKU if there is one.
  let offerId: string | undefined;
  try {
    const existing = await ebayFetch<{ offers?: { offerId: string }[] }>(
      account,
      `/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${MARKETPLACE_ID}`,
    );
    offerId = existing.offers?.[0]?.offerId;
  } catch (e) {
    if (!(e instanceof EbayError && e.status === 404)) throw e;
  }
  if (offerId) {
    await ebayFetch(account, `/sell/inventory/v1/offer/${offerId}`, { method: "PUT", body: JSON.stringify(offerBody) });
  } else {
    const created = await ebayFetch<{ offerId: string }>(account, `/sell/inventory/v1/offer`, {
      method: "POST",
      body: JSON.stringify(offerBody),
    });
    offerId = created.offerId;
  }

  const published = await ebayFetch<{ listingId: string }>(account, `/sell/inventory/v1/offer/${offerId}/publish`, {
    method: "POST",
  });
  const listingUrl = `${isProd ? "https://www.ebay.com" : "https://sandbox.ebay.com"}/itm/${published.listingId}`;
  return { listingId: published.listingId, offerId, url: listingUrl, categoryId };
}

/** End an eBay listing (withdraw the offer). The inventory item stays so it can be relisted. */
export async function withdrawFromEbay(userId: string, offerId: string) {
  const account = await getEbayAccount(userId);
  if (!account) throw new EbayError("eBay is not connected.");
  try {
    await ebayFetch(account, `/sell/inventory/v1/offer/${offerId}/withdraw`, { method: "POST" });
  } catch (e) {
    // Already ended / sold out — treat as success.
    if (e instanceof EbayError && (e.status === 404 || e.status === 400)) return;
    throw e;
  }
}

type EbayOrder = {
  orderId: string;
  creationDate: string;
  orderPaymentStatus: string;
  totalMarketplaceFee?: { value: string };
  lineItems: { sku?: string; legacyItemId?: string; lineItemCost: { value: string }; deliveryCost?: { shippingCost?: { value: string } } }[];
};

/** Fetch recent paid orders so sold items can be delisted everywhere else. */
export async function fetchRecentEbayOrders(account: MarketplaceAccount) {
  // Always look back a few days: an order can be paid well after it was created, and
  // sales already recorded are skipped, so re-reading them is harmless.
  const days = account.lastSyncedAt ? 3 : 7;
  const filter = `creationdate:[${new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()}..]`;
  const res = await ebayFetch<{ orders?: EbayOrder[] }>(
    account,
    `/sell/fulfillment/v1/order?filter=${encodeURIComponent(filter)}&limit=200`,
  );
  await db.marketplaceAccount.update({ where: { id: account.id }, data: { lastSyncedAt: new Date() } });
  return (res.orders ?? []).filter((o) => o.orderPaymentStatus === "PAID" || o.orderPaymentStatus === "PARTIALLY_REFUNDED");
}
