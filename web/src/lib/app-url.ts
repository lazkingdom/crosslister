/**
 * Absolute URL on this app's public address. Behind a host's proxy (e.g. Railway)
 * the incoming request URL is the internal one (localhost:8080), so never build
 * browser redirects from req.url.
 */
export function appUrl(path: string, req?: Request) {
  const base = process.env.APP_URL?.replace(/\/$/, "") || (req ? new URL(req.url).origin : "");
  return new URL(path, base + "/");
}
