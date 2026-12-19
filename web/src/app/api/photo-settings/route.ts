import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";

const MODES = ["OFF", "COVER", "ALL"];

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ autoEnhance: user.autoEnhancePhotos, whiteBackground: user.autoWhiteBackground });
}

/** Automatic photo touch-up settings (shared by the whole team account). */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { autoEnhance?: boolean; whiteBackground?: string };
  const updated = await db.user.update({
    where: { id: user.id },
    data: {
      ...(typeof body.autoEnhance === "boolean" ? { autoEnhancePhotos: body.autoEnhance } : {}),
      ...(body.whiteBackground && MODES.includes(body.whiteBackground) ? { autoWhiteBackground: body.whiteBackground } : {}),
    },
  });
  return NextResponse.json({ autoEnhance: updated.autoEnhancePhotos, whiteBackground: updated.autoWhiteBackground });
}
