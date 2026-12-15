import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { readImage } from "@/lib/storage";
import { makeZip } from "@/lib/zip";

/** Download all of an item's photos as one .zip, named in cover-first order. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  const { id } = await params;
  const item = await db.item.findFirst({
    where: { id, userId: user.id },
    include: { images: { orderBy: { position: "asc" } } },
  });
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (item.images.length === 0) return NextResponse.json({ error: "This item has no photos" }, { status: 404 });

  const base =
    (item.sku || item.title)
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "photos";
  const files = [];
  for (const [i, img] of item.images.entries()) {
    try {
      const { data } = await readImage(img.fileName);
      const ext = img.fileName.split(".").pop() || "jpg";
      files.push({ name: `${base}-${String(i + 1).padStart(2, "0")}.${ext}`, data });
    } catch {
      // skip a photo that can't be read
    }
  }
  return new NextResponse(new Uint8Array(makeZip(files)), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${base}-photos.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
