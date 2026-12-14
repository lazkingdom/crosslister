"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { createSession, destroySession, emailTaken, sha256, hashPassword, verifyPassword } from "@/lib/auth";

export type AuthState = { error?: string };

// Only allow redirects to pages on this site.
const safeNext = (form: FormData) => {
  const next = String(form.get("next") ?? "");
  return next.startsWith("/") && !next.startsWith("//") ? next : "/inventory";
};

export async function signup(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const name = String(form.get("name") ?? "").trim() || null;
  if (!/^\S+@\S+\.\S+$/.test(email)) return { error: "Enter a valid email." };
  if (password.length < 8) return { error: "Password must be at least 8 characters." };
  if (await emailTaken(email)) return { error: "An account with this email already exists." };
  const user = await db.user.create({ data: { email, name, passwordHash: await hashPassword(password) } });
  await createSession(user.id);
  redirect(safeNext(form));
}

export async function login(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const user = await db.user.findUnique({ where: { email } });
  if (user) {
    if (!(await verifyPassword(password, user.passwordHash))) return { error: "Wrong email or password." };
    await createSession(user.id);
    redirect(safeNext(form));
  }
  const member = await db.member.findUnique({ where: { email } });
  if (!member || !(await verifyPassword(password, member.passwordHash))) return { error: "Wrong email or password." };
  await createSession(member.ownerId, member.id);
  redirect(safeNext(form));
}

/** A teammate creates their login from an invite link. */
export async function joinTeam(_prev: AuthState, form: FormData): Promise<AuthState> {
  const token = String(form.get("invite") ?? "");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const name = String(form.get("name") ?? "").trim() || null;
  const invite = await db.invite.findUnique({ where: { tokenHash: sha256(token) } });
  if (!invite || invite.usedAt || invite.expiresAt < new Date()) {
    return { error: "This invite link has expired or was already used. Ask for a new one." };
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) return { error: "Enter a valid email." };
  if (password.length < 8) return { error: "Password must be at least 8 characters." };
  if (await emailTaken(email)) return { error: "This email already has a login. Use a different email." };
  // Mark the invite used first so the same link can't create two logins.
  const claimed = await db.invite.updateMany({ where: { id: invite.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count === 0) return { error: "This invite link was already used. Ask for a new one." };
  const member = await db.member.create({
    data: { ownerId: invite.ownerId, email, name, passwordHash: await hashPassword(password) },
  });
  await createSession(invite.ownerId, member.id);
  redirect("/inventory");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}
