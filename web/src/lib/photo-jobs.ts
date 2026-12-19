import "server-only";
import { db } from "./db";
import { renderPhoto } from "./photo-edit";

export type PhotoState = { enhanced: boolean; bgRemoved: boolean };
export type PhotoInfo = PhotoState & { file: string; version: number; pending: boolean; error: string | null };

/** Re-make a stored photo from its original with the given touch-ups (both off = the original back). */
export async function editStoredPhoto(fileName: string, target: PhotoState, opts: { byUser?: boolean } = {}) {
  const img = await db.storedImage.findUnique({ where: { fileName } });
  if (!img) throw new Error("Photo not found");
  const ext = fileName.split(".").pop()!;
  if (ext === "gif") throw new Error("GIF photos can't be touched up");
  const original = Buffer.from(img.originalData ?? img.data);
  const undo = !target.enhanced && !target.bgRemoved;
  const data = undo ? original : await renderPhoto(original, ext, { enhance: target.enhanced, background: target.bgRemoved });
  return db.storedImage.update({
    where: { fileName },
    data: {
      data: new Uint8Array(data),
      originalData: undo ? null : new Uint8Array(original),
      enhanced: target.enhanced,
      bgRemoved: target.bgRemoved,
      version: { increment: 1 },
      editError: null,
      autoPending: false,
      ...(opts.byUser ? { userUndone: undo } : {}),
    },
  });
}

/** Touch-up state of an item's photos, for the photo grid. */
export async function photoInfo(fileNames: string[]): Promise<PhotoInfo[]> {
  const rows = await db.storedImage.findMany({
    where: { fileName: { in: fileNames } },
    select: { fileName: true, version: true, enhanced: true, bgRemoved: true, autoPending: true, editError: true },
  });
  const by = new Map(rows.map((r) => [r.fileName, r]));
  return fileNames.map((file) => {
    const r = by.get(file);
    return { file, version: r?.version ?? 0, enhanced: !!r?.enhanced, bgRemoved: !!r?.bgRemoved, pending: !!r?.autoPending, error: r?.editError ?? null };
  });
}

/** Mark an item's cover for a white background if the owner chose "cover photo". */
export async function queueCoverTouchUp(itemId: string) {
  const cover = await db.itemImage.findFirst({ where: { itemId }, orderBy: { position: "asc" }, include: { item: { include: { user: true } } } });
  if (!cover || cover.item.user.autoWhiteBackground !== "COVER") return;
  await db.storedImage.updateMany({
    where: { fileName: cover.fileName, autoEligible: true, bgRemoved: false, userUndone: false, editError: null },
    data: { autoPending: true },
  });
  kickPhotoJob();
}

/** Apply the automatic touch-ups to photos waiting for them. Returns how many were done. */
export async function processPendingPhotos(limit = 20) {
  const pending = await db.storedImage.findMany({
    where: { autoPending: true },
    select: { fileName: true, enhanced: true, bgRemoved: true, userUndone: true, createdAt: true },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  let done = 0;
  for (const p of pending) {
    const uses = await db.itemImage.findMany({ where: { fileName: p.fileName }, include: { item: { include: { user: true } } } });
    if (uses.length === 0) {
      // Uploaded for an item that isn't saved yet; wait a while for it.
      if (Date.now() - p.createdAt.getTime() > 60 * 60 * 1000) {
        await db.storedImage.update({ where: { fileName: p.fileName }, data: { autoPending: false } });
      }
      continue;
    }
    const user = uses[0].item.user;
    const isCover = uses.some((u) => u.position === 0);
    const target = {
      enhanced: p.enhanced || user.autoEnhancePhotos,
      bgRemoved: p.bgRemoved || user.autoWhiteBackground === "ALL" || (user.autoWhiteBackground === "COVER" && isCover),
    };
    if (p.userUndone || (target.enhanced === p.enhanced && target.bgRemoved === p.bgRemoved)) {
      await db.storedImage.update({ where: { fileName: p.fileName }, data: { autoPending: false } });
      continue;
    }
    try {
      await editStoredPhoto(p.fileName, target);
      done++;
    } catch (e) {
      // Keep whatever worked: e.g. enhance only if no item could be found for the white background.
      const message = e instanceof Error ? e.message : String(e);
      if (target.bgRemoved && !p.bgRemoved && target.enhanced && !p.enhanced) {
        await editStoredPhoto(p.fileName, { enhanced: true, bgRemoved: false }).catch(() => {});
      }
      await db.storedImage.update({ where: { fileName: p.fileName }, data: { autoPending: false, editError: message.slice(0, 300) } });
    }
  }
  return done;
}

// Runs the queue in the background right after uploads, one run at a time.
const g = globalThis as unknown as { __clPhotoJob?: Promise<void> | null; __clPhotoAgain?: boolean };
export function kickPhotoJob() {
  if (g.__clPhotoJob) {
    g.__clPhotoAgain = true;
    return;
  }
  g.__clPhotoJob = (async () => {
    do {
      g.__clPhotoAgain = false;
      try {
        while ((await processPendingPhotos(10)) > 0) {
          /* keep going while there's work */
        }
      } catch (e) {
        console.error("Photo touch-ups failed", e);
      }
    } while (g.__clPhotoAgain);
  })().finally(() => {
    g.__clPhotoJob = null;
  });
}
