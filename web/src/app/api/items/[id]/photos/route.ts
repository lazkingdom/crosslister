import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { saveImage } from "@/lib/storage";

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
  return NextResponse.json({ files: images.map((i) => i.fileName), now }, { headers: { "Cache-Control": "no-store" } });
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
      const fileName = await saveImage(file);
      await db.itemImage.create({ data: { itemId: id, fileName, position: position++ } });
      saved.push(fileName);
    }
    await db.item.update({ where: { id }, data: { updatedAt: new Date() } });
    return NextResponse.json({ files: saved });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Upload failed" }, { status: 400 });
  }
}
