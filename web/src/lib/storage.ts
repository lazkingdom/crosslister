import "server-only";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";

// Local-disk storage. For production on serverless hosts, swap this file for S3/R2 storage.
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ?? "./uploads");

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

export async function saveImage(file: File): Promise<string> {
  const ext = ALLOWED_IMAGE_TYPES[file.type];
  if (!ext) throw new Error(`Unsupported image type: ${file.type || "unknown"}`);
  if (file.size > 12 * 1024 * 1024) throw new Error("Image is larger than 12 MB");
  await mkdir(UPLOAD_DIR, { recursive: true });
  const name = `${randomBytes(16).toString("hex")}.${ext}`;
  await writeFile(path.join(UPLOAD_DIR, name), Buffer.from(await file.arrayBuffer()));
  return name;
}

export async function readImage(fileName: string) {
  if (!SAFE_NAME.test(fileName)) throw new Error("Invalid file name");
  const ext = fileName.split(".").pop()!;
  const data = await readFile(path.join(UPLOAD_DIR, fileName));
  return { data, mediaType: MEDIA_TYPES[ext] };
}

/** Public URL for an image; marketplaces fetch photos from here. */
export function imageUrl(fileName: string, absolute = false) {
  const rel = `/api/uploads/${fileName}`;
  return absolute ? `${(process.env.APP_URL ?? "").replace(/\/$/, "")}${rel}` : rel;
}
