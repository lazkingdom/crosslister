import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { imageUrl, saveImage } from "@/lib/storage";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (files.length === 0) return NextResponse.json({ error: "No files" }, { status: 400 });
  try {
    const saved = [];
    for (const file of files.slice(0, 24)) {
      const fileName = await saveImage(file, { auto: true });
      saved.push({ fileName, url: imageUrl(fileName) });
    }
    return NextResponse.json({ files: saved });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Upload failed" }, { status: 400 });
  }
}
