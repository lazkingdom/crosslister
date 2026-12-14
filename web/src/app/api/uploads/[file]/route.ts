import { readImage } from "@/lib/storage";

// Public on purpose: eBay and the browser extension download listing photos from here.
// File names are random 128-bit values, so they cannot be guessed.
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  try {
    const { data, mediaType } = await readImage(file);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mediaType,
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
      },
    });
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
