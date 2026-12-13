const STYLES: Record<string, string> = {
  DRAFT: "bg-stone-100 text-stone-600",
  ACTIVE: "bg-emerald-100 text-emerald-800",
  SOLD: "bg-violet-100 text-violet-800",
  ARCHIVED: "bg-stone-100 text-stone-400",
  QUEUED: "bg-amber-100 text-amber-800",
  POSTING: "bg-sky-100 text-sky-800",
  LISTED: "bg-emerald-100 text-emerald-800",
  ERROR: "bg-red-100 text-red-700",
  DELISTING: "bg-amber-100 text-amber-800",
  DELISTED: "bg-stone-100 text-stone-500",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STYLES[status] ?? "bg-stone-100"}`}>
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  );
}
