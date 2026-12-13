import { NextResponse } from "next/server";

// The extension calls these endpoints from its own origin with a bearer token (no cookies),
// so a permissive CORS policy is safe here.
export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: CORS_HEADERS });

export const preflight = () => new Response(null, { status: 204, headers: CORS_HEADERS });
