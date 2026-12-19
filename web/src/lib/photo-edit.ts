import "server-only";
import { fork, type ChildProcess } from "child_process";
import { createWriteStream } from "fs";
import { mkdir, rename, stat } from "fs/promises";
import path from "path";
import os from "os";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import sharp, { type Sharp } from "sharp";

// Photo touch-ups: automatic enhancement (sharp) and white backgrounds (the BiRefNet cutout model).

/**
 * Even out the light and colour: fix a colour cast, lift dull or dark photos, add a touch of
 * saturation and sharpness. Highlights are never pushed to pure white, so white and silver
 * parts of an item keep their detail.
 */
export async function enhancePhoto(input: Buffer): Promise<Sharp> {
  const base = sharp(input).rotate();
  const { data } = await base.clone().resize(256, 256, { fit: "inside" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = data.length / 3;
  let r = 0;
  let g = 0;
  let b = 0;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    r += data[i * 3];
    g += data[i * 3 + 1];
    b += data[i * 3 + 2];
    hist[Math.round(0.299 * data[i * 3] + 0.587 * data[i * 3 + 1] + 0.114 * data[i * 3 + 2])]++;
  }
  r /= n;
  g /= n;
  b /= n;
  const pct = (p: number) => {
    let sum = 0;
    for (let v = 0; v < 256; v++) if ((sum += hist[v]) >= n * p) return v;
    return 255;
  };
  const lo = pct(0.003);
  const hi = pct(0.997);
  const grey = (r + g + b) / 3;
  // Grey-world white balance, half strength and limited to ±10%.
  const gain = (m: number) => Math.min(1.1, Math.max(0.9, 1 + (grey / Math.max(m, 1) - 1) * 0.5));
  // Lift a dull black point a little, and stretch only photos whose brightest parts are too dim.
  const black = Math.min(lo, 12);
  const stretch = hi < 235 ? Math.min(1.2, 245 / Math.max(hi - black, 1)) : Math.min(1.04, 252 / Math.max(hi - black, 1));
  const brightness = grey < 90 ? 1.1 : grey < 130 ? 1.05 : 1;
  return base
    .linear(
      [gain(r) * stretch, gain(g) * stretch, gain(b) * stretch],
      [-black * stretch, -black * stretch, -black * stretch],
    )
    .modulate({ brightness, saturation: 1.06 })
    .sharpen({ sigma: 0.6 });
}

// ---- Background removal ------------------------------------------------------------------

const MODEL_URL =
  process.env.BG_MODEL_URL || "https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx";
const MODEL_PATH = process.env.BG_MODEL_PATH || path.join(os.tmpdir(), "crosslister-models", "birefnet-general-tiny.onnx");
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
  const clean = await refineMask(small);
  return sharp(clean, { raw: { width: SIZE, height: SIZE, channels: 1 } }).resize(width, height, { fit: "fill" }).extractChannel(0).raw().toBuffer();
}

/**
 * Make the model's soft mask solid: everything inside the item's outline counts as item
 * (light stripes, white labels and shiny spots are often missed otherwise), with soft edges.
 */
async function refineMask(soft: Buffer): Promise<Buffer> {
  const n = SIZE * SIZE;
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = soft[i] > 110 ? 1 : 0;
  // Background = what can be reached from the photo's edges without crossing the item.
  const outside = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  const push = (i: number) => {
    if (!inside[i] && !outside[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < SIZE; x++) {
    push(x);
    push((SIZE - 1) * SIZE + x);
  }
  for (let y = 0; y < SIZE; y++) {
    push(y * SIZE);
    push(y * SIZE + SIZE - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % SIZE;
    if (x > 0) push(i - 1);
    if (x < SIZE - 1) push(i + 1);
    if (i >= SIZE) push(i - SIZE);
    if (i < n - SIZE) push(i + SIZE);
  }
  const solid = Buffer.alloc(n);
  for (let i = 0; i < n; i++) solid[i] = outside[i] ? Math.min(soft[i], 60) : 255;
  // Soft, slightly tightened edge (no halo of the old background).
  const edge = await sharp(solid, { raw: { width: SIZE, height: SIZE, channels: 1 } }).blur(1.2).extractChannel(0).raw().toBuffer();
  for (let i = 0; i < n; i++) edge[i] = edge[i] < 40 ? 0 : Math.min(255, Math.round((edge[i] - 40) * 1.19));
  return edge;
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
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const side = Math.round(Math.max(w, h) * 1.12);
    const ox = Math.round((side - w) / 2);
    const oy = Math.round((side - h) / 2);

    // A soft shadow under the item keeps white and light parts from melting into the background.
    const dy = Math.round(side * 0.008); // light from slightly above
    const placed = Buffer.alloc(side * side);
    for (let y = 0; y < h; y++) {
      const ty = y + oy + dy;
      if (ty >= side) break;
      for (let x = 0; x < w; x++) placed[ty * side + x + ox] = mask[(y + minY) * width + x + minX];
    }
    const shadow = await sharp(placed, { raw: { width: side, height: side, channels: 1 } })
      .blur(Math.max(2, side * 0.01))
      .extractChannel(0)
      .raw()
      .toBuffer();

    const out = Buffer.alloc(side * side * 3);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const i = y * side + x;
        const backdrop = 255 - shadow[i] * 0.09; // at most ~9% darker, right at the item's edge
        const sx = x - ox + minX;
        const sy = y - oy + minY;
        const inBox = sx >= minX && sx <= maxX && sy >= minY && sy <= maxY;
        const a = inBox ? mask[sy * width + sx] / 255 : 0;
        for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round((inBox ? rgb[(sy * width + sx) * 3 + c] : 0) * a + backdrop * (1 - a));
      }
    }
    return sharp(out, { raw: { width: side, height: side, channels: 3 } });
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
