import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { editStoredPhoto, photoInfo } from "@/lib/photo-jobs";

export const maxDuration = 300;

type Body = { file?: string; all?: boolean; action: "enhance" | "background" | "undo" };

/** Touch up one photo (or all of an item's photos): enhance, white background, or back to the original. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Body;
  const images = await db.itemImage.findMany({ where: { itemId: id, item: { userId: user.id } }, orderBy: { position: "asc" } });
  const targets = body.all ? images.map((i) => i.fileName) : images.filter((i) => i.fileName === body.file).map((i) => i.fileName);
  if (targets.length === 0) return NextResponse.json({ error: "That photo isn't on this item (save the item first)" }, { status: 400 });

  const errors: string[] = [];
  for (const file of targets) {
    const now = await db.storedImage.findUnique({ where: { fileName: file }, select: { enhanced: true, bgRemoved: true } });
    if (!now) continue;
    const target =
      body.action === "undo"
        ? { enhanced: false, bgRemoved: false }
        : body.action === "enhance"
          ? { enhanced: true, bgRemoved: now.bgRemoved }
          : { enhanced: now.enhanced, bgRemoved: true };
    if (target.enhanced === now.enhanced && target.bgRemoved === now.bgRemoved) continue;
    try {
      await editStoredPhoto(file, target, { byUser: true });
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return NextResponse.json({
    photos: await photoInfo(images.map((i) => i.fileName)),
    error: errors.length ? [...new Set(errors)].join("; ") : undefined,
  });
}
