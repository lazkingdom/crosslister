import Link from "next/link";
import { requireLogin } from "@/lib/auth";
import { logout } from "../(auth)/actions";
import { ThemeToggle } from "@/components/ThemeToggle";

const NAV = [
  { href: "/inventory", label: "Inventory" },
  { href: "/connections", label: "Connections" },
  { href: "/analytics", label: "Analytics" },
  { href: "/team", label: "Team" },
  { href: "/phone", label: "📷 Phone app" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const login = await requireLogin();
  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-surface">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
          <Link href="/inventory" className="text-lg font-semibold text-emerald-800">Crosslister</Link>
          <nav className="flex gap-4 text-sm">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="text-stone-600 hover:text-stone-900">{n.label}</Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-stone-500">
            <ThemeToggle />
            <span className="hidden sm:inline">{login.email}</span>
            <form action={logout}><button className="text-stone-600 hover:text-stone-900">Sign out</button></form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
