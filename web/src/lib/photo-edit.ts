import "server-only";
import { fork, type ChildProcess } from "child_process";
import { createWriteStream } from "fs";
import { mkdir, rename, stat } from "fs/promises";
import path from "path";
import os from "os";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import sharp, { type Sharp } from "sharp";

// Photo touch-ups: automatic enhancement (sharp) and white backgrounds (an ONNX cutout model).

/**
 * Even out the light and colour: fix a colour cast, stretch the contrast a little,
 * brighten slightly, add a touch of saturation and sharpness. Kept gentle so clothes keep their true colour.
 */
export async function enhancePhoto(input: Buffer): Promise<Sharp> {
  const base = sharp(input).rotate();
  const { channels } = await base.clone().stats();
  const [r, g, b] = channels.map((c) => c.mean);
  const grey = (r + g + b) / 3;
  // Grey-world white balance, half strength and limited to ±12%.
  const gain = (m: number) => Math.min(1.12, Math.max(0.88, 1 + ((grey / Math.max(m, 1)) - 1) * 0.5));
  // Brighten dark photos more than bright ones.
  const brightness = grey < 90 ? 1.12 : grey < 130 ? 1.06 : grey > 200 ? 1 : 1.03;
  return base
    .linear([gain(r), gain(g), gain(b)], [0, 0, 0])
    .normalise({ lower: 0.5, upper: 99.5 })
    .modulate({ brightness, saturation: 1.08 })
    .sharpen({ sigma: 0.7 });
}

// ---- Background removal ------------------------------------------------------------------

const MODEL_URL =
  process.env.BG_MODEL_URL || "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx";
const MODEL_PATH = process.env.BG_MODEL_PATH || path.join(os.tmpdir(), "crosslister-models", "isnet-general-use.onnx");
const SIZE = 1024;

async function ensureModel() {
  const ok = await stat(MODEL_PATH).then((s) => s.size > 1_000_000).catch(() => false);
  if (ok) return;
  await mkdir(path.dirname(MODEL_PATH), { recursive: true });
  const res = await fetch(MODEL_URL);
  if (!res.ok || !res.body) throw new Error(`Couldn't download the background model (${res.status})`);
  const tmp = `${MODEL_PATH}.${process.pid}.part`;
  await pipeline(Readable.fromWeb(res.body as import("stream/web").ReadableStream), createWriteStream(tmp));
  await rename(tmp, MODEL_PATH);
}

// The model runs in a helper process (bg-worker.mjs) that exits when idle, so its memory
// (several hundred MB, which the host bills for) is given back between uses.
let worker: ChildProcess | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (mask: Buffer) => void; reject: (e: Error) => void }>();

function getWorker() {
  if (worker && worker.connected) return worker;
  const w = fork(path.join(process.cwd(), "bg-worker.mjs"), [], { serialization: "advanced", stdio: ["ignore", "inherit", "inherit", "ipc"] });
  w.on("message", (msg: { id: number; mask?: Uint8Array; error?: string }) => {
    const p = waiting.get(msg.id);
    if (!p) return;
    waiting.delete(msg.id);
    if (msg.mask) p.resolve(Buffer.from(msg.mask));
    else p.reject(new Error(msg.error || "Background removal failed"));
  });
  w.on("exit", () => {
    if (worker === w) worker = null;
    for (const [id, p] of waiting) {
      waiting.delete(id);
      p.reject(new Error("Background removal stopped unexpectedly"));
    }
  });
  worker = w;
  return w;
}

// One cutout at a time keeps memory use steady.
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

/** A 0–255 mask (1 channel, same size as the photo) of the main subject. */
async function subjectMask(img: Sharp, width: number, height: number): Promise<Buffer> {
  await ensureModel();
  const rgb = await img.clone().resize(SIZE, SIZE, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const id = nextId++;
  const small = await new Promise<Buffer>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    getWorker().send({ id, modelPath: MODEL_PATH, rgb });
  });
  return sharp(small, { raw: { width: SIZE, height: SIZE, channels: 1 } }).resize(width, height, { fit: "fill" }).extractChannel(0).raw().toBuffer();
}

/**
 * Put the item on a clean white background, centred on a square with a small margin
 * (the shape marketplaces show best). Throws if no clear subject is found.
 */
export async function whiteBackground(img: Sharp): Promise<Sharp> {
  return oneAtATime(async () => {
    const flat = sharp(await img.clone().removeAlpha().png().toBuffer());
    const { width = 0, height = 0 } = await flat.metadata();
    const mask = await subjectMask(flat, width, height);

    // Bounding box of the subject.
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let covered = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (mask[y * width + x] > 128) {
          covered++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0 || covered < width * height * 0.02) throw new Error("Couldn't find the item in this photo");

    const rgb = await flat.raw().toBuffer();
    const out = Buffer.alloc(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      const a = mask[i] / 255;
      for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(rgb[i * 3 + c] * a + 255 * (1 - a));
    }
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const side = Math.round(Math.max(w, h) * 1.12);
    const cut = await sharp(out, { raw: { width, height, channels: 3 } }).extract({ left: minX, top: minY, width: w, height: h }).png().toBuffer();
    return sharp({ create: { width: side, height: side, channels: 3, background: "#ffffff" } }).composite([
      { input: cut, left: Math.round((side - w) / 2), top: Math.round((side - h) / 2) },
    ]);
  });
}

/** Apply the chosen touch-ups to the original photo. `ext` decides the output format. */
export async function renderPhoto(original: Buffer, ext: string, opts: { enhance: boolean; background: boolean }) {
  let img = opts.enhance ? await enhancePhoto(original) : sharp(original).rotate();
  if (opts.background) img = await whiteBackground(img);
  // Same 2000px limit as uploads.
  img = sharp(await img.png().toBuffer()).resize(2000, 2000, { fit: "inside", withoutEnlargement: true });
  if (ext === "png") return img.png().toBuffer();
  if (ext === "webp") return img.webp({ quality: 90 }).toBuffer();
  return img.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}
