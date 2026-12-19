// Background-removal helper process. Started by src/lib/photo-edit.ts when a photo needs a
// white background; it exits after a minute without work so its memory is given back.
import * as ort from "onnxruntime-node";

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
      intraOpNumThreads: 2,
      graphOptimizationLevel: "all",
      enableCpuMemArena: false,
    });
    const rgb = Buffer.from(msg.rgb);
    let max = 1;
    for (let i = 0; i < rgb.length; i++) if (rgb[i] > max) max = rgb[i];
    const plane = SIZE * SIZE;
    const input = new Float32Array(3 * plane);
    // Same preparation the model was trained with: scale to 0–1, subtract 0.5.
    for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) input[c * plane + i] = rgb[i * 3 + c] / max - 0.5;
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
    const pred = out[session.outputNames[0]].data;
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
