import Link from "next/link";

export const metadata = { title: "Crosslister Camera" };

export default function CaptureLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-screen max-w-md bg-stone-50">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-3">
        <Link href="/capture" className="font-semibold text-emerald-800">📷 Crosslister</Link>
        <Link href="/inventory" className="ml-auto text-sm text-stone-500">Full site</Link>
      </header>
      <main className="p-4">{children}</main>
    </div>
  );
}
