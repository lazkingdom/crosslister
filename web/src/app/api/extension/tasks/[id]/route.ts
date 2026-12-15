import { getUserFromBearer } from "@/lib/auth";
import { db } from "@/lib/db";
import { json, preflight } from "@/lib/extension-api";

export const OPTIONS = preflight;

/** Lets the extension notice a task was finished on the website (e.g. the user pasted the link there). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUserFromBearer(req);
  if (!user) return json({ error: "Invalid token" }, 401);
  const { id } = await params;
  const task = await db.task.findFirst({ where: { id, userId: user.id }, select: { status: true } });
  if (!task) return json({ error: "Task not found" }, 404);
  return json({ status: task.status });
}
