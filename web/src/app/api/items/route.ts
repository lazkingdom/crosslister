import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";

/** Create a draft item (used by the phone app before taking photos). */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { title?: string };
  const title =
    body.title?.trim().slice(0, 120) ||
    `New item ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  const item = await db.item.create({
    data: { userId: user.id, title, sku: `CL-${randomBytes(4).toString("hex").toUpperCase()}`, status: "DRAFT" },
  });
  return NextResponse.json({ id: item.id });
}
