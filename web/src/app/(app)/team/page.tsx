import { requireLogin } from "@/lib/auth";
import { db } from "@/lib/db";
import { InviteCreator } from "@/components/InviteCreator";
import { removeMemberAction, revokeInviteAction } from "../actions";

export default async function TeamPage() {
  const { user, member, isOwner } = await requireLogin();
  const [members, invites] = await Promise.all([
    db.member.findMany({ where: { ownerId: user.id }, orderBy: { createdAt: "asc" } }),
    isOwner
      ? db.invite.findMany({ where: { ownerId: user.id, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } })
      : Promise.resolve([]),
  ]);

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Team</h1>
        <p className="text-sm text-stone-500">
          Everyone here signs in with their own email and password and works in the same inventory, listings and connections.
        </p>
      </div>

      <section className="card space-y-3">
        <h2 className="font-semibold">People with access</h2>
        <ul className="divide-y divide-stone-100">
          <li className="flex items-center gap-3 py-2">
            <div>
              <div className="font-medium">{user.name ?? user.email}{isOwner && <span className="text-stone-400"> (you)</span>}</div>
              <div className="text-xs text-stone-500">{user.email} · Owner</div>
            </div>
          </li>
          {members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2">
              <div>
                <div className="font-medium">{m.name ?? m.email}{member?.id === m.id && <span className="text-stone-400"> (you)</span>}</div>
                <div className="text-xs text-stone-500">{m.email} · Teammate · joined {m.createdAt.toLocaleDateString()}</div>
              </div>
              {isOwner && (
                <form action={removeMemberAction} className="ml-auto">
                  <input type="hidden" name="id" value={m.id} />
                  <button className="btn-danger">Remove</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </section>

      {isOwner ? (
        <section className="card space-y-3">
          <h2 className="font-semibold">Add a teammate</h2>
          <p className="text-sm text-stone-600">
            Create a link and send it to them. They open it, enter their own email and password, and they&apos;re in.
            Teammates can add and edit items, take photos, post and delist. Only you can invite or remove people and disconnect eBay.
          </p>
          <InviteCreator />
          {invites.length > 0 && (
            <div className="pt-2">
              <h3 className="mb-1 text-sm font-medium">Unused invite links</h3>
              <ul className="space-y-1 text-sm">
                {invites.map((inv) => (
                  <li key={inv.id} className="flex items-center gap-3">
                    <span className="text-stone-600">Created {inv.createdAt.toLocaleString()} · expires {inv.expiresAt.toLocaleDateString()}</span>
                    <form action={revokeInviteAction} className="ml-auto">
                      <input type="hidden" name="id" value={inv.id} />
                      <button className="text-red-600 hover:underline">Cancel</button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ) : (
        <p className="text-sm text-stone-500">Ask the account owner ({user.email}) to add or remove people.</p>
      )}
    </div>
  );
}
