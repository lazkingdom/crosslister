import "server-only";
import { readFile } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { db } from "./db";

// Photos are stored in the database, so they survive redeploys on hosts like Railway
// without any disk/volume setup. Files from older versions on UPLOAD_DIR are still read.
const LEGACY_UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ?? "./uploads");

export const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const MEDIA_TYPES: Record<string, "image/jpeg" | "image/png" | "image/webp" | "image/gif"> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

const SAFE_NAME = /^[a-zA-Z0-9_-]+\.(jpg|png|webp|gif)$/;
const MAX_BYTES = 12 * 1024 * 1024;

/** Store a photo. `auto`: it came from the user's camera/computer, so the automatic touch-ups apply. */
export async function saveImage(file: File, opts: { auto?: boolean } = {}): Promise<string> {
  const ext = ALLOWED_IMAGE_TYPES[file.type];
  if (!ext) {
    throw new Error(
      file.type === "image/heic" || file.type === "image/heif"
        ? "iPhone HEIC photos aren't supported here. Use the phone app, or set iPhone Camera → Formats → Most Compatible."
        : `Unsupported image type: ${file.type || "unknown"}`,
    );
  }
  if (file.size > MAX_BYTES) throw new Error("Image is larger than 12 MB");
  const fileName = `${randomBytes(16).toString("hex")}.${ext}`;
  await db.storedImage.create({
    data: { fileName, mediaType: file.type, data: Buffer.from(await file.arrayBuffer()), autoPending: !!opts.auto && ext !== "gif", autoEligible: !!opts.auto && ext !== "gif" },
  });
  return fileName;
}

export async function readImage(fileName: string) {
  if (!SAFE_NAME.test(fileName)) throw new Error("Invalid file name");
  const stored = await db.storedImage.findUnique({ where: { fileName } });
  if (stored) return { data: Buffer.from(stored.data), mediaType: MEDIA_TYPES[fileName.split(".").pop()!], version: stored.version };
  const data = await readFile(path.join(LEGACY_UPLOAD_DIR, fileName));
  return { data, mediaType: MEDIA_TYPES[fileName.split(".").pop()!], version: 0 };
}

/** Public URL for an image; marketplaces fetch photos from here. */
export function imageUrl(fileName: string, absolute = false) {
  const rel = `/api/uploads/${fileName}`;
  return absolute ? `${(process.env.APP_URL ?? "").replace(/\/$/, "")}${rel}` : rel;
}

/** Re-encode a large photo to at most 2000px on the long side (like phone uploads). */
export async function shrinkPhoto(data: Buffer): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp(data).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
}

/** Shrink stored photos larger than 2000px (e.g. full-size originals imported from eBay). Each is checked once. */
export async function shrinkLargeStoredPhotos(limit = 30) {
  const rows = await db.$queryRaw<{ fileName: string }[]>`
    SELECT "fileName" FROM "StoredImage" WHERE NOT "sizeChecked" AND octet_length(data) > 1500000 LIMIT ${limit}`;
  let shrunk = 0;
  const sharp = (await import("sharp")).default;
  for (const { fileName } of rows) {
    const img = await db.storedImage.findUnique({ where: { fileName } });
    if (!img) continue;
    try {
      const meta = await sharp(Buffer.from(img.data)).metadata();
      if (Math.max(meta.width ?? 0, meta.height ?? 0) > 2000) {
        const small = await shrinkPhoto(Buffer.from(img.data));
        await db.storedImage.update({ where: { fileName }, data: { data: new Uint8Array(small), mediaType: "image/jpeg", sizeChecked: true } });
        shrunk++;
        continue;
      }
    } catch (e) {
      console.error("Could not shrink photo", fileName, e);
    }
    await db.storedImage.update({ where: { fileName }, data: { sizeChecked: true } });
  }
  return shrunk;
}
