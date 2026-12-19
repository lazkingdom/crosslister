import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { findAnthropicKey } from "@/lib/ai";

// Open /api/health in the browser to see which version is running and whether photos are stored.
export async function GET() {
  const version = (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.SOURCE_COMMIT ?? "unknown").slice(0, 7);
  const report: Record<string, unknown> = { version, photoStorage: "database", time: new Date().toISOString() };
  try {
    await db.$queryRaw`SELECT 1`;
    report.database = "ok";
  } catch (e) {
    report.database = `error: ${e instanceof Error ? e.message : String(e)}`;
  }
  try {
    report.storedPhotos = await db.storedImage.count();
  } catch (e) {
    report.storedPhotos = `error (database update missing?): ${e instanceof Error ? e.message.split("\n").pop() : String(e)}`;
  }
  try {
    const last = await db.marketplaceAccount.findFirst({ where: { marketplace: "EBAY" }, orderBy: { lastSyncedAt: { sort: "desc", nulls: "last" } } });
    report.ebaySaleCheck = last ? { lastRun: last.lastSyncedAt?.toISOString() ?? "not yet", ok: !last.lastSyncError } : "no eBay account connected";
  } catch {
    /* ignore */
  }
  // Only says whether the AI key is there (never the key itself), and names of look-alike variables.
  const ai = findAnthropicKey();
  report.aiKey = ai.key ? `set (as ${ai.name}, starts ${ai.key.slice(0, 7)}…)` : "missing";
  if (!ai.key) {
    report.aiLookalikeVariables = Object.keys(process.env).filter((n) => /anthropic|claude|api.?key/i.test(n));
  }
  const user = await getCurrentUser().catch(() => null);
  if (user) {
    const photos = await db.itemImage.findMany({
      where: { item: { userId: user.id } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { fileName: true, createdAt: true },
    });
    const stored = new Set(
      (await db.storedImage.findMany({ where: { fileName: { in: photos.map((p) => p.fileName) } }, select: { fileName: true } })).map(
        (s) => s.fileName,
      ),
    );
    report.yourLatestPhotos = photos.map((p) => ({
      file: p.fileName,
      added: p.createdAt.toISOString(),
      inDatabase: stored.has(p.fileName),
    }));
  }
  return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
}
