import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { db } from "./db";

const SESSION_COOKIE = "cl_session";
const SESSION_DAYS = 30;

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

/** Signs in. userId is always the account owner; memberId is set when a teammate signs in. */
export async function createSession(userId: string, memberId?: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.session.create({ data: { id: sha256(token), userId, memberId, expiresAt } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { id: sha256(token) } });
  jar.delete(SESSION_COOKIE);
}

async function currentSession() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({ where: { id: sha256(token) }, include: { user: true, member: true } });
  if (!session || session.expiresAt < new Date()) return null;
  return session;
}

/** The account (owner) whose inventory is being worked on, whoever on the team is signed in. */
export async function getCurrentUser() {
  return (await currentSession())?.user ?? null;
}

/** Who is signed in: the owner, or a teammate (member) working in the owner's account. */
export async function getCurrentLogin() {
  const session = await currentSession();
  if (!session) return null;
  const { user, member } = session;
  return { user, member, isOwner: !member, email: member?.email ?? user.email, name: member?.name ?? user.name };
}

export async function requireLogin() {
  const login = await getCurrentLogin();
  if (!login) redirect("/login");
  return login;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * Issues a new token for the browser extension. Only the hash is stored; the token is shown once.
 * Each teammate has their own token, so several computers can run the extension at once.
 */
export async function issueExtensionToken(login: { user: { id: string }; member: { id: string } | null }) {
  const token = `clx_${randomBytes(24).toString("base64url")}`;
  if (login.member) {
    await db.member.update({ where: { id: login.member.id }, data: { extensionTokenHash: sha256(token) } });
  } else {
    await db.user.update({ where: { id: login.user.id }, data: { extensionTokenHash: sha256(token) } });
  }
  return token;
}

/** Authenticates a request from the browser extension (Authorization: Bearer clx_...). */
export async function getUserFromBearer(req: Request) {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const hash = sha256(token);
  const user = await db.user.findUnique({ where: { extensionTokenHash: hash } });
  if (user) {
    await db.user.update({ where: { id: user.id }, data: { extensionLastSeen: new Date() } });
    return { ...user, loginEmail: user.email };
  }
  // A teammate's extension works on the owner's account.
  const member = await db.member.findUnique({ where: { extensionTokenHash: hash }, include: { owner: true } });
  if (!member) return null;
  await db.member.update({ where: { id: member.id }, data: { extensionLastSeen: new Date() } });
  return { ...member.owner, loginEmail: member.email };
}

/** True if this email already belongs to an owner or a teammate. */
export async function emailTaken(email: string) {
  return Boolean((await db.user.findUnique({ where: { email } })) ?? (await db.member.findUnique({ where: { email } })));
}
