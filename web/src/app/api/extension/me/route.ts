import { getUserFromBearer } from "@/lib/auth";
import { db } from "@/lib/db";
import { json, preflight } from "@/lib/extension-api";

export const OPTIONS = preflight;

export async function GET(req: Request) {
  const user = await getUserFromBearer(req);
  if (!user) return json({ error: "Invalid token" }, 401);
  const pending = await db.task.count({ where: { userId: user.id, status: "PENDING" } });
  return json({ email: user.loginEmail, pendingTasks: pending });
}
