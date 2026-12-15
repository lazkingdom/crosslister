import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getEbayAccount } from "@/lib/marketplaces/ebay";
import { EbayImporter } from "@/components/EbayImporter";

export default async function ImportPage() {
  const user = await requireUser();
  const ebay = await getEbayAccount(user.id);
  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <Link href="/inventory" className="text-sm text-stone-500">← Inventory</Link>
        <h1 className="text-2xl font-semibold">Import from eBay</h1>
        <p className="text-sm text-stone-500">
          Brings your active eBay listings into Crosslister with their photos, description, item specifics and package weight.
          Nothing changes on eBay. Imported items show as listed on eBay, so you can crosslist them, and they come down
          everywhere when they sell.
        </p>
      </div>
      {ebay ? (
        <EbayImporter />
      ) : (
        <div className="card text-sm">
          Connect eBay first on the <Link className="text-emerald-700 underline" href="/connections">Connections</Link> page.
        </div>
      )}
    </div>
  );
}
