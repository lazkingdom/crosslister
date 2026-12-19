import { readImage } from "@/lib/storage";

// Public on purpose: eBay and the browser extension download listing photos from here.
// File names are random 128-bit values, so they cannot be guessed.
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  try {
    const { data, mediaType, version } = await readImage(file);
    // Photos can be touched up later (same name, new version), so browsers check back with a cheap 304.
    const etag = `"v${version}"`;
    const headers = { "Cache-Control": "public, no-cache", ETag: etag, "Access-Control-Allow-Origin": "*" };
    if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(new Uint8Array(data), { headers: { ...headers, "Content-Type": mediaType } });
  } catch (e) {
    const missing = e instanceof Error && "code" in e && (e as NodeJS.ErrnoException).code === "ENOENT";
    if (!missing) console.error("Photo read failed", file, e);
    return new Response(
      missing
        ? "Photo not found: it isn't in the database, and the old file was deleted by a redeploy."
        : `Photo could not be read: ${e instanceof Error ? e.message : String(e)}`,
      { status: missing ? 404 : 500, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } },
    );
  }
}
