import { getUserFromBearer } from "@/lib/auth";
import { db } from "@/lib/db";
import { json, preflight } from "@/lib/extension-api";

export const OPTIONS = preflight;

type Body = { success: boolean; externalId?: string; url?: string; error?: string };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUserFromBearer(req);
  if (!user) return json({ error: "Invalid token" }, 401);
  const { id } = await params;
  const body = (await req.json()) as Body;

  const task = await db.task.findFirst({ where: { id, userId: user.id } });
  if (!task) return json({ error: "Task not found" }, 404);
  if (task.status !== "CLAIMED") return json({ ok: true, ignored: true });

  await db.task.update({
    where: { id },
    data: { status: body.success ? "DONE" : "FAILED", error: body.error ?? null, finishedAt: new Date() },
  });

  if (task.type === "POST") {
    await db.listing.update({
      where: { id: task.listingId },
      data: body.success
        ? { status: "LISTED", externalId: body.externalId ?? null, url: body.url ?? null, listedAt: new Date(), error: null }
        : { status: "ERROR", error: body.error ?? "The extension could not post this listing" },
    });
  } else {
    await db.listing.update({
      where: { id: task.listingId },
      data: body.success
        ? { status: "DELISTED", delistedAt: new Date(), error: null }
        : { status: "ERROR", error: `Delist failed: ${body.error ?? "unknown error"} — please remove it manually` },
    });
  }
  return json({ ok: true });
}
