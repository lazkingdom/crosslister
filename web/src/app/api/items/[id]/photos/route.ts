import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { saveImage } from "@/lib/storage";
import { kickPhotoJob, photoInfo, queueCoverTouchUp } from "@/lib/photo-jobs";

const MAX_PHOTOS = 24;

async function ownedItem(req: Request, id: string) {
  const user = await getCurrentUser();
  if (!user) return null;
  return db.item.findFirst({ where: { id, userId: user.id } });
}

/** List an item's photos in order (the computer polls this to show phone uploads live). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await ownedItem(req, id))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const now = Date.now();
  const images = await db.itemImage.findMany({ where: { itemId: id }, orderBy: { position: "asc" } });
  const files = images.map((i) => i.fileName);
  return NextResponse.json({ files, now, photos: await photoInfo(files) }, { headers: { "Cache-Control": "no-store" } });
}

/** Add photos to the end of an item's photo list. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = await ownedItem(req, id);
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (files.length === 0) return NextResponse.json({ error: "No photos" }, { status: 400 });

  const count = await db.itemImage.count({ where: { itemId: id } });
  if (count >= MAX_PHOTOS) return NextResponse.json({ error: `This item already has ${MAX_PHOTOS} photos` }, { status: 400 });

  try {
    const last = await db.itemImage.findFirst({ where: { itemId: id }, orderBy: { position: "desc" } });
    let position = (last?.position ?? -1) + 1;
    const saved: string[] = [];
    for (const file of files.slice(0, MAX_PHOTOS - count)) {
      const fileName = await saveImage(file, { auto: true });
      await db.itemImage.create({ data: { itemId: id, fileName, position: position++ } });
      saved.push(fileName);
    }
    await db.item.update({ where: { id }, data: { updatedAt: new Date() } });
    kickPhotoJob();
    return NextResponse.json({ files: saved });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Upload failed" }, { status: 400 });
  }
}

/** Remove one photo from an item (the phone app's ✕ button). */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await ownedItem(req, id))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const file = new URL(req.url).searchParams.get("file");
  if (!file) return NextResponse.json({ error: "Which photo?" }, { status: 400 });

  await db.itemImage.deleteMany({ where: { itemId: id, fileName: file } });
  // Re-number the rest so the first photo stays the cover.
  const rest = await db.itemImage.findMany({ where: { itemId: id }, orderBy: { position: "asc" } });
  await db.$transaction(rest.map((img, i) => db.itemImage.update({ where: { id: img.id }, data: { position: i } })));
  // Free the stored bytes unless another item still uses this photo.
  if ((await db.itemImage.count({ where: { fileName: file } })) === 0) {
    await db.storedImage.deleteMany({ where: { fileName: file } });
  }
  await db.item.update({ where: { id }, data: { updatedAt: new Date() } });
  await queueCoverTouchUp(id);
  return NextResponse.json({ files: rest.map((r) => r.fileName) });
}

/** Make one photo the cover (first photo). Body: { cover: fileName }. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await ownedItem(req, id))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { cover } = (await req.json().catch(() => ({}))) as { cover?: string };
  const images = await db.itemImage.findMany({ where: { itemId: id }, orderBy: { position: "asc" } });
  const chosen = images.find((i) => i.fileName === cover);
  if (!chosen) return NextResponse.json({ error: "That photo isn't on this item anymore" }, { status: 400 });
  const ordered = [chosen, ...images.filter((i) => i.id !== chosen.id)];
  await db.$transaction(ordered.map((img, i) => db.itemImage.update({ where: { id: img.id }, data: { position: i } })));
  await db.item.update({ where: { id }, data: { updatedAt: new Date() } });
  await queueCoverTouchUp(id);
  return NextResponse.json({ files: ordered.map((i) => i.fileName) });
}
