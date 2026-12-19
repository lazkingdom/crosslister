import { requireLogin } from "@/lib/auth";
import { db } from "@/lib/db";
import { ebayConfigured, type EbaySettings } from "@/lib/marketplaces/ebay";
import { TokenGenerator } from "@/components/TokenGenerator";
import { checkEbaySalesAction, setEbayAutoImportAction, disconnectEbay, refreshEbayPoliciesAction, saveEbaySettings } from "../actions";

const ERRORS: Record<string, string> = {
  ebay_not_configured: "eBay keys are missing. Add EBAY_CLIENT_ID, EBAY_CLIENT_SECRET and EBAY_RUNAME to .env.",
  ebay_denied: "eBay connection was cancelled or declined. Click Connect eBay to try again.",
  ebay_no_code: "eBay didn't send back a sign-in code. Click Connect eBay to try again.",
  ebay_restart:
    "The eBay sign-in took too long or was started somewhere else. Click Connect eBay below to start again (if you just created your eBay account, you're already signed in, so it will be quick).",
  ebay_policies: "Couldn't load your policies from eBay. Wait a minute and click Refresh policies again; if it keeps failing, click Disconnect and Connect eBay again.",
  ebay_sync: "Checking eBay for sales failed. The error is shown in the eBay box below.",
  ebay_failed: "eBay accepted the sign-in but the app couldn't finish connecting. Check EBAY_CLIENT_ID, EBAY_CLIENT_SECRET and EBAY_RUNAME in Railway, then try again.",
};

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string; saved?: string; refreshed?: string; checked?: string }> }) {
  const login = await requireLogin();
  const { user } = login;
  const { error, connected, saved, refreshed, checked } = await searchParams;
  const ebay = await db.marketplaceAccount.findUnique({
    where: { userId_marketplace: { userId: user.id, marketplace: "EBAY" } },
  });
  const settings = (ebay?.settings ?? {}) as EbaySettings;
  // The extension may run on several teammates' computers; show the most recent check-in.
  const others = await db.member.findMany({ where: { ownerId: user.id }, select: { extensionLastSeen: true } });
  const seen = [user.extensionLastSeen, ...others.map((m) => m.extensionLastSeen)]
    .filter((d): d is Date => Boolean(d))
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const online = seen && Date.now() - seen.getTime() < 10 * 60 * 1000;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Connections</h1>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{ERRORS[error] ?? error}</p>}
      {connected && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">eBay connected ✓</p>}
      {saved && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">eBay settings saved ✓</p>}
      {checked !== undefined && (
        <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          Checked eBay ✓ {checked === "0" ? "No new sales." : `${checked} new sale(s) recorded, and those items are being removed from your other sites.`}
        </p>
      )}
      {refreshed && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Policies refreshed from eBay ✓</p>}

      <section className="card space-y-4">
        <div className="flex items-center gap-3">
          <span className="h-3 w-3 rounded-full bg-[#0064d2]" />
          <h2 className="font-semibold">eBay</h2>
          <span className="text-xs text-stone-500">Official API · {process.env.EBAY_ENV === "production" ? "production" : "sandbox"}</span>
          <div className="ml-auto">
            {ebay ? (
              login.isOwner && <form action={disconnectEbay}><button className="btn-danger">Disconnect</button></form>
            ) : (
              <a className="btn-primary" href="/api/ebay/connect" aria-disabled={!ebayConfigured()}>Connect eBay</a>
            )}
          </div>
        </div>
        {!ebayConfigured() && (
          <p className="text-sm text-amber-700">Add your eBay developer keys to <code>.env</code> first (see README).</p>
        )}
        {ebay && (
          <form action={saveEbaySettings} className="grid gap-3 sm:grid-cols-2">
            <PolicySelect label="Shipping policy" name="fulfillmentPolicyId" options={settings.policies?.fulfillment} value={settings.fulfillmentPolicyId} />
            <PolicySelect label="Payment policy" name="paymentPolicyId" options={settings.policies?.payment} value={settings.paymentPolicyId} />
            <PolicySelect label="Return policy" name="returnPolicyId" options={settings.policies?.return} value={settings.returnPolicyId} />
            <div>
              <label className="label">Ship-from ZIP code</label>
              <input className="input" name="postalCode" defaultValue={settings.postalCode ?? ""} required />
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <button className="btn-primary">Save eBay settings</button>
              <button className="btn-secondary" formAction={refreshEbayPoliciesAction}>Refresh policies</button>
            </div>
            {!settings.policies?.fulfillment?.length && (
              <p className="text-sm text-amber-700 sm:col-span-2">
                No business policies found. Create shipping, payment and return policies in eBay Seller Hub → Account → Business policies, then click Refresh policies.
              </p>
            )}
          </form>
        )}
        {ebay && (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-stone-100 pt-4 text-sm">
            <div>
              <div className="font-medium">Automatic sale check</div>
              <div className="text-stone-500">
                Every 10 minutes Crosslister checks eBay for new sales and removes sold items from your other sites.
                {" "}Last checked: {ebay.lastSyncedAt ? ebay.lastSyncedAt.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }) + " (Eastern)" : "not yet"}
              </div>
              {ebay.lastSyncError && <div className="mt-1 text-red-600">Last check failed: {ebay.lastSyncError}</div>}
            </div>
            <form action={checkEbaySalesAction} className="ml-auto">
              <button className="btn-secondary">Check eBay now</button>
            </form>
          </div>
        )}
        {ebay && (
          <div className="mt-4 border-t border-stone-100 pt-4 text-sm">
            <div className="font-medium">Edits made on eBay</div>
            <div className="text-stone-500">
              When you change a listing on eBay (title, price, description, photos, item specifics, quantity), Crosslister copies the change to the item within about 10 minutes. Changes you make in Crosslister are sent to eBay right away.
              {ebay.lastEditSyncAt && (
                <> Last check: {ebay.lastEditSyncAt.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })} (Eastern).</>
              )}
            </div>
          </div>
        )}
        {ebay && (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-stone-100 pt-4 text-sm">
            <div>
              <div className="font-medium">Automatic import</div>
              <div className="text-stone-500">
                {ebay.autoImport
                  ? "On: new listings you create directly on eBay show up in Crosslister within about 10 minutes. Listings from before this was turned on: use Inventory → Import from eBay."
                  : "Off: use Inventory → Import from eBay to bring in listings made on eBay."}
                {ebay.autoImport && ebay.lastImportAt && (
                  <> Last check: {ebay.lastImportAt.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })} (Eastern), {ebay.lastImportCount ?? 0} new.</>
                )}
              </div>
            </div>
            <form action={setEbayAutoImportAction} className="ml-auto">
              {!ebay.autoImport && <input type="hidden" name="autoImport" value="on" />}
              <button className="btn-secondary">{ebay.autoImport ? "Turn off" : "Turn on"}</button>
            </form>
          </div>
        )}
      </section>

      <section className="card space-y-4">
        <div className="flex items-center gap-3">
          <h2 className="font-semibold">Browser extension</h2>
          <span className="text-xs text-stone-500">Posts to Poshmark, Mercari, Depop, Facebook Marketplace, Vinted, Grailed and Etsy from your own logged-in browser</span>
          <span className={`ml-auto rounded-full px-2 py-0.5 text-xs ${online ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-500"}`}>
            {online ? "Online" : seen ? `Last seen ${seen.toLocaleString()}` : "Not connected"}
          </span>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-stone-600">
          <li>In Chrome open <code>chrome://extensions</code>, turn on Developer mode, click “Load unpacked” and pick the <code>extension</code> folder.</li>
          <li>Generate a token below and paste it, plus this site&apos;s address, into the extension popup.</li>
          <li>Log in to each site you sell on (Poshmark, Mercari, Depop, Facebook, Vinted, Grailed, Etsy) in the same Chrome profile.</li>
        </ol>
        <TokenGenerator hasToken={Boolean((login.member ?? user).extensionTokenHash)} />
      </section>
    </div>
  );
}

function PolicySelect({ label, name, options, value }: { label: string; name: string; options?: { id: string; name: string }[]; value?: string }) {
  return (
    <div>
      <label className="label">{label}</label>
      <select className="input" name={name} defaultValue={value}>
        {(options ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        {!options?.length && <option value="">None found</option>}
      </select>
    </div>
  );
}
