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

export async function saveImage(file: File): Promise<string> {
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
    data: { fileName, mediaType: file.type, data: Buffer.from(await file.arrayBuffer()) },
  });
  return fileName;
}

export async function readImage(fileName: string) {
  if (!SAFE_NAME.test(fileName)) throw new Error("Invalid file name");
  const stored = await db.storedImage.findUnique({ where: { fileName } });
  if (stored) return { data: Buffer.from(stored.data), mediaType: MEDIA_TYPES[fileName.split(".").pop()!] };
  const data = await readFile(path.join(LEGACY_UPLOAD_DIR, fileName));
  return { data, mediaType: MEDIA_TYPES[fileName.split(".").pop()!] };
}

/** Public URL for an image; marketplaces fetch photos from here. */
export function imageUrl(fileName: string, absolute = false) {
  const rel = `/api/uploads/${fileName}`;
  return absolute ? `${(process.env.APP_URL ?? "").replace(/\/$/, "")}${rel}` : rel;
}
