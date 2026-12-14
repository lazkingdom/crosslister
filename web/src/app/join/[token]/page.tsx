import Link from "next/link";
import { db } from "@/lib/db";
import { sha256 } from "@/lib/auth";
import { JoinForm } from "@/components/JoinForm";

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await db.invite.findUnique({ where: { tokenHash: sha256(token) }, include: { owner: true } });
  const valid = invite && !invite.usedAt && invite.expiresAt > new Date();
  if (!valid) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="card max-w-sm space-y-3 text-center">
          <h1 className="text-xl font-semibold">Invite link not valid</h1>
          <p className="text-sm text-stone-600">It expired or was already used. Ask the account owner for a new link.</p>
          <Link className="text-emerald-700 underline" href="/login">Go to sign in</Link>
        </div>
      </div>
    );
  }
  return <JoinForm token={token} team={invite.owner.name ?? invite.owner.email} />;
}
