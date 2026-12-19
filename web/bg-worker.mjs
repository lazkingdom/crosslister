// Background-removal helper process (BiRefNet cutout model). Started by src/lib/photo-edit.ts when a photo needs a
// white background; it exits after a minute without work so its memory is given back.
import * as ort from "onnxruntime-node";
import os from "os";

const SIZE = 1024;
let session = null;
let idle = null;

function idleExit() {
  clearTimeout(idle);
  idle = setTimeout(() => process.exit(0), 60_000);
}

process.on("message", async (msg) => {
  try {
    session ??= await ort.InferenceSession.create(msg.modelPath, {
      intraOpNumThreads: Math.max(1, Math.min(4, os.cpus().length)),
      graphOptimizationLevel: "all",
      enableCpuMemArena: false,
    });
    const rgb = Buffer.from(msg.rgb);
    const plane = SIZE * SIZE;
    const input = new Float32Array(3 * plane);
    // BiRefNet was trained on ImageNet-normalised pictures.
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) input[c * plane + i] = (rgb[i * 3 + c] / 255 - mean[c]) / std[c];
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
    const raw = out[session.outputNames[0]].data;
    const pred = new Float32Array(plane);
    for (let i = 0; i < plane; i++) pred[i] = 1 / (1 + Math.exp(-raw[i]));
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < plane; i++) {
      if (pred[i] < lo) lo = pred[i];
      if (pred[i] > hi) hi = pred[i];
    }
    const mask = Buffer.alloc(plane);
    const range = hi - lo || 1;
    for (let i = 0; i < plane; i++) mask[i] = Math.round(((pred[i] - lo) / range) * 255);
    process.send({ id: msg.id, mask });
  } catch (e) {
    process.send({ id: msg.id, error: e?.message || String(e) });
  }
  idleExit();
});
idleExit();
