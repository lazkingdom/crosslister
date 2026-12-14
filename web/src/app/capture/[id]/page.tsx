import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PhoneUploader } from "@/components/PhoneUploader";

export default async function CaptureItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=/capture/${id}`);
  const item = await db.item.findFirst({
    where: { id, userId: user.id },
    include: { images: { orderBy: { position: "asc" } } },
  });
  if (!item) notFound();

  return (
    <div className="space-y-4">
      <div>
        <Link href="/capture" className="text-sm text-stone-500">‹ All items</Link>
        <h1 className="mt-1 text-xl font-semibold">{item.title}</h1>
        <p className="text-xs text-stone-500">SKU {item.sku}</p>
      </div>
      <PhoneUploader itemId={item.id} initial={item.images.map((i) => i.fileName)} />
      <p className="text-center text-sm text-stone-500">
        Photos show up on your computer automatically. Finish the listing there, or{" "}
        <Link className="text-emerald-700 underline" href={`/inventory/${item.id}`}>open it here</Link>.
      </p>
    </div>
  );
}
