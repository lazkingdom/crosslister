"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ItemCondition, Marketplace } from "@prisma/client";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { issueExtensionToken, requireLogin, requireUser, sha256 } from "@/lib/auth";
import { appUrl } from "@/lib/app-url";
import { crosslistItem, delistListing, markItemSold, pushItemToEbay } from "@/lib/crosslist";
import { syncAllEbaySales } from "@/lib/sync";
import { pullEbayEdits } from "@/lib/ebay-pull";
import { kickPhotoJob, queueCoverTouchUp } from "@/lib/photo-jobs";
import { refreshPolicies, type EbaySettings } from "@/lib/marketplaces/ebay";
import { CONDITIONS, MARKETPLACES, marketplaceInfo } from "@/lib/marketplaces";
import { exampleLink, parseListingLink } from "@/lib/marketplaces/links";
import { toCents } from "@/lib/money";

const str = (form: FormData, key: string) => {
  const v = String(form.get(key) ?? "").trim();
  return v === "" ? null : v;
};

export type SaveState = { error?: string };

export async function saveItem(_prev: SaveState, form: FormData): Promise<SaveState> {
  const user = await requireUser();
  const id = str(form, "id");
  const title = str(form, "title");
  if (!title) return { error: "Title is required." };

  const condition = str(form, "condition") as ItemCondition | null;
  if (condition && !CONDITIONS.some((c) => c.id === condition)) return { error: "Invalid condition." };

  let imageFileNames: string[] = [];
  try {
    imageFileNames = JSON.parse(String(form.get("images") ?? "[]"));
  } catch {
    return { error: "Invalid photo list." };
  }

  const attributes: Record<string, string | number | Record<string, string>> = {};
  for (const key of ["material", "style", "ebayCategoryId", "ebayCategoryName", "originalPrice"]) {
    const v = str(form, key);
    if (v) attributes[key] = v;
  }
  // Package weight and size, for shipping.
  for (const key of ["weightLb", "weightOz", "lengthIn", "widthIn", "heightIn"]) {
    const n = Number(str(form, key));
    if (Number.isFinite(n) && n > 0) attributes[key] = Math.round(n * 100) / 100;
  }
  // eBay item specifics chosen for the category: { "Department": "Men", ... }
  try {
    const raw = JSON.parse(String(form.get("ebayAspects") ?? "{}")) as Record<string, unknown>;
    const aspects: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw).slice(0, 60)) {
      if (typeof v === "string" && v.trim() && k.length <= 65) aspects[k] = v.trim().slice(0, 200);
    }
    if (Object.keys(aspects).length) attributes.ebayAspects = aspects;
  } catch {
    /* ignore a malformed field */
  }

  const data = {
    title: title.slice(0, 120),
    description: str(form, "description") ?? "",
    brand: str(form, "brand"),
    category: str(form, "category"),
    size: str(form, "size"),
    color: str(form, "color"),
    condition: condition ?? "GOOD",
    priceCents: toCents(form.get("price")) ?? 0,
    costCents: toCents(form.get("cost")),
    quantity: Math.max(1, Number(form.get("quantity") ?? 1) || 1),
    tags: (str(form, "tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 20),
    attributes,
  };

  let itemId = id;
  if (id) {
    const existing = await db.item.findFirst({ where: { id, userId: user.id } });
    if (!existing) return { error: "Item not found." };
    await db.item.update({ where: { id }, data });
  } else {
    const sku = str(form, "sku") ?? `CL-${randomBytes(4).toString("hex").toUpperCase()}`;
    if (await db.item.findFirst({ where: { userId: user.id, sku } })) return { error: `SKU ${sku} is already used.` };
    const created = await db.item.create({ data: { ...data, sku, userId: user.id } });
    itemId = created.id;
  }

  // Keep photos uploaded from the phone after this form last synced, even if the form didn't show them yet.
  const syncedAt = new Date(Number(form.get("imagesSyncedAt")) || 0);
  const arrivedLater = await db.itemImage.findMany({
    where: { itemId: itemId!, createdAt: { gt: syncedAt }, fileName: { notIn: imageFileNames } },
    orderBy: { position: "asc" },
  });
  const finalNames = [...imageFileNames, ...arrivedLater.map((i) => i.fileName)].slice(0, 24);

  await db.itemImage.deleteMany({ where: { itemId: itemId! } });
  if (finalNames.length) {
    await db.itemImage.createMany({
      data: finalNames.map((fileName, position) => ({ itemId: itemId!, fileName, position })),
    });
  }
  // Automatic touch-ups for new photos (and a white background for a new cover).
  kickPhotoJob();
  await queueCoverTouchUp(itemId!);
  // Edits go straight to a live eBay listing.
  const pushed = id ? await pushItemToEbay(user.id, itemId!) : null;
  revalidatePath("/inventory");
  redirect(`/inventory/${itemId}?saved=1${pushed ? `&ebay=${pushed.ok ? "updated" : "failed"}` : ""}`);
}

export async function deleteItem(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  const item = await db.item.findFirst({ where: { id, userId: user.id }, include: { listings: true } });
  if (!item) return;
  for (const l of item.listings) await delistListing(user.id, l.id, "manual");
  await db.item.update({ where: { id }, data: { status: "ARCHIVED" } });
  revalidatePath("/inventory");
  redirect("/inventory");
}

export async function crosslistAction(form: FormData) {
  const user = await requireUser();
  const itemId = String(form.get("itemId"));
  const chosen = form.getAll("marketplace").map(String) as Marketplace[];
  const valid = chosen.filter((m) => MARKETPLACES.some((x) => x.id === m && x.supported));
  if (valid.length) await crosslistItem(user.id, itemId, valid);
  revalidatePath(`/inventory/${itemId}`);
}

export async function delistAction(form: FormData) {
  const user = await requireUser();
  const listingId = String(form.get("listingId"));
  await delistListing(user.id, listingId, "manual");
  revalidatePath(`/inventory/${String(form.get("itemId"))}`);
}

export async function markSoldAction(form: FormData) {
  const user = await requireUser();
  const itemId = String(form.get("itemId"));
  const marketplace = String(form.get("marketplace")) as Marketplace;
  if (!MARKETPLACES.some((m) => m.id === marketplace)) return;
  await markItemSold(user.id, itemId, {
    marketplace,
    salePriceCents: toCents(form.get("salePrice")) ?? 0,
    feesCents: toCents(form.get("fees")) ?? 0,
    shippingCents: toCents(form.get("shipping")) ?? 0,
  });
  revalidatePath(`/inventory/${itemId}`);
  revalidatePath("/inventory");
}

export async function saveEbaySettings(form: FormData) {
  const user = await requireUser();
  const account = await db.marketplaceAccount.findUnique({
    where: { userId_marketplace: { userId: user.id, marketplace: "EBAY" } },
  });
  if (!account) return;
  const current = (account.settings ?? {}) as EbaySettings;
  const postalCode = str(form, "postalCode") ?? undefined;
  const settings: EbaySettings = {
    ...current,
    fulfillmentPolicyId: str(form, "fulfillmentPolicyId") ?? current.fulfillmentPolicyId,
    paymentPolicyId: str(form, "paymentPolicyId") ?? current.paymentPolicyId,
    returnPolicyId: str(form, "returnPolicyId") ?? current.returnPolicyId,
    postalCode,
    country: "US",
    // A new ZIP code means a new location must be created.
    merchantLocationKey: postalCode === current.postalCode ? current.merchantLocationKey : undefined,
  };
  await db.marketplaceAccount.update({ where: { id: account.id }, data: { settings } });
  revalidatePath("/connections");
  redirect("/connections?saved=ebay");
}

export async function refreshEbayPoliciesAction() {
  const user = await requireUser();
  const account = await db.marketplaceAccount.findUnique({
    where: { userId_marketplace: { userId: user.id, marketplace: "EBAY" } },
  });
  let result = "refreshed=ebay";
  if (account) {
    try {
      await refreshPolicies(account);
    } catch (e) {
      console.error("Refreshing eBay policies failed", e);
      result = "error=ebay_policies";
    }
  }
  revalidatePath("/connections");
  redirect(`/connections?${result}`);
}

export async function disconnectEbay() {
  const { user, isOwner } = await requireLogin();
  if (!isOwner) return; // only the account owner can disconnect eBay
  await db.marketplaceAccount.deleteMany({ where: { userId: user.id, marketplace: "EBAY" } });
  revalidatePath("/connections");
}

export type TokenState = { token?: string };

export async function generateExtensionTokenAction(): Promise<TokenState> {
  const token = await issueExtensionToken(await requireLogin());
  revalidatePath("/connections");
  return { token };
}

// ---- Team ----

export type InviteState = { link?: string; error?: string };

const INVITE_DAYS = 7;

/** Owner only: makes a single-use link a teammate opens to create their own login. */
export async function createInviteAction(): Promise<InviteState> {
  const { user, isOwner } = await requireLogin();
  if (!isOwner) return { error: "Only the account owner can invite people." };
  const token = randomBytes(24).toString("base64url");
  await db.invite.create({
    data: { ownerId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000) },
  });
  revalidatePath("/team");
  return { link: appUrl(`/join/${token}`).toString() };
}

export async function revokeInviteAction(form: FormData) {
  const { user, isOwner } = await requireLogin();
  if (!isOwner) return;
  await db.invite.deleteMany({ where: { id: String(form.get("id")), ownerId: user.id, usedAt: null } });
  revalidatePath("/team");
}

/** Owner only: removes a teammate's login and signs them out everywhere. */
export async function removeMemberAction(form: FormData) {
  const { user, isOwner } = await requireLogin();
  if (!isOwner) return;
  await db.member.deleteMany({ where: { id: String(form.get("id")), ownerId: user.id } });
  revalidatePath("/team");
}

/** "Check for sales now" on the Connections page. */
export async function checkEbaySalesAction() {
  const user = await requireUser();
  const result = await syncAllEbaySales(user.id);
  await pullEbayEdits(user.id);
  revalidatePath("/connections");
  revalidatePath("/inventory");
  redirect(result.errors.length ? "/connections?error=ebay_sync" : `/connections?checked=${result.sales}`);
}

/** Connections page: turn automatic eBay import on or off. */
export async function setEbayAutoImportAction(form: FormData) {
  const user = await requireUser();
  await db.marketplaceAccount.updateMany({
    where: { userId: user.id, marketplace: "EBAY" },
    // Turning it on starts fresh: older listings are brought in from the Import page instead.
    data: form.get("autoImport") === "on" ? { autoImport: true, autoImportSince: new Date() } : { autoImport: false },
  });
  revalidatePath("/connections");
}

export type LinkState = { error?: string; ok?: boolean };

/** Save a listing link the user pasted, for when the extension couldn't spot the new listing itself. */
export async function saveListingLinkAction(_prev: LinkState, form: FormData): Promise<LinkState> {
  const user = await requireUser();
  const listingId = String(form.get("listingId"));
  const listing = await db.listing.findFirst({ where: { id: listingId, item: { userId: user.id } } });
  if (!listing) return { error: "Listing not found" };

  const raw = String(form.get("url") ?? "").trim();
  if (!raw) return { error: "Paste the link first" };
  if (/posh\.mk|bit\.ly|tinyurl/i.test(raw)) {
    return { error: "That's a short share link. Open it, then copy the address from the browser's address bar." };
  }
  const parsed = parseListingLink(listing.marketplace, raw);
  if (!parsed) return { error: `That doesn't look like a ${marketplaceInfo(listing.marketplace).name} listing link. It should look like ${exampleLink(listing.marketplace)}` };

  await db.listing.update({
    where: { id: listing.id },
    data: { status: "LISTED", externalId: parsed.externalId, url: parsed.url, listedAt: listing.listedAt ?? new Date(), error: null },
  });
  // Close the posting task so the extension moves on instead of waiting for it.
  await db.task.updateMany({
    where: { listingId: listing.id, type: "POST", status: { in: ["PENDING", "CLAIMED"] } },
    data: { status: "DONE", finishedAt: new Date(), error: null },
  });
  revalidatePath(`/inventory/${listing.itemId}`);
  return { ok: true };
}
