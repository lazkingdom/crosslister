export const metadata = { title: "Privacy policy · Crosslister" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-6 py-12 text-sm leading-6 text-stone-700">
      <h1 className="text-2xl font-semibold text-stone-900">Privacy policy</h1>
      <p>Crosslister helps sellers manage listings across marketplaces. This page explains what data it keeps.</p>
      <h2 className="font-semibold text-stone-900">What we store</h2>
      <ul className="list-disc pl-5">
        <li>Your account email and a hashed password.</li>
        <li>The items, photos, prices and sales you enter.</li>
        <li>Access tokens for marketplaces you connect (such as eBay), used only to create, update and end your listings and to read your orders so sold items can be delisted elsewhere.</li>
      </ul>
      <h2 className="font-semibold text-stone-900">How it is used</h2>
      <p>
        Your data is used only to provide the service to you. It is not sold or shared, except that listing details and photos are
        sent to the marketplaces you choose to post to, and photos may be sent to an AI provider (Anthropic) when you use the AI
        listing writer.
      </p>
      <h2 className="font-semibold text-stone-900">Your choices</h2>
      <p>You can disconnect a marketplace at any time on the Connections page, and ask for your account to be deleted by contacting the site owner.</p>
    </main>
  );
}
