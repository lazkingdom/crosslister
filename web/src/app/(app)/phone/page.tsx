import QRCode from "qrcode";
import { headers } from "next/headers";

export default async function PhonePage() {
  const h = await headers();
  const origin = process.env.APP_URL?.replace(/\/$/, "") || `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const url = `${origin}/capture`;
  const svg = await QRCode.toString(url, { type: "svg", margin: 1, width: 240, color: { dark: "#064e3b", light: "#ffffff" } });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Phone app</h1>
      <div className="grid gap-6 md:grid-cols-[auto_1fr]">
        <div className="card flex flex-col items-center gap-3">
          <div className="h-60 w-60" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="text-sm text-stone-500">Scan with your phone&apos;s camera</p>
          <code className="break-all text-xs text-stone-500">{url}</code>
        </div>
        <div className="card space-y-4 text-sm text-stone-700">
          <div>
            <h2 className="mb-1 font-semibold text-stone-900">1. Open it on your phone</h2>
            <p>Point your phone&apos;s camera at the QR code and tap the link. Sign in once; it remembers you for 30 days.</p>
          </div>
          <div>
            <h2 className="mb-1 font-semibold text-stone-900">2. Add it to your home screen</h2>
            <p><strong>iPhone (Safari):</strong> tap the Share button → <em>Add to Home Screen</em>.</p>
            <p><strong>Android (Chrome):</strong> tap ⋮ → <em>Add to Home screen</em> (or <em>Install app</em>).</p>
            <p className="text-stone-500">It then opens straight to the camera page, like an app.</p>
          </div>
          <div>
            <h2 className="mb-1 font-semibold text-stone-900">3. Take photos</h2>
            <p>Tap <em>Start new item</em> (or pick an existing one), then <em>Take photo</em> for each shot.</p>
          </div>
          <div>
            <h2 className="mb-1 font-semibold text-stone-900">4. Finish on your computer</h2>
            <p>
              Open the item under <em>Inventory</em>. Photos from your phone appear there by themselves within a few
              seconds. Use the AI writer, fill in the details and post.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
