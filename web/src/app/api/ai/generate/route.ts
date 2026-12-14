import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { getCurrentUser } from "@/lib/auth";
import { AINotConfiguredError, AIRefusalError, generateListingDraft } from "@/lib/ai";

export const maxDuration = 120;

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { fileNames, notes } = (await req.json()) as { fileNames?: string[]; notes?: string };
  if (!Array.isArray(fileNames) || fileNames.length === 0) {
    return NextResponse.json({ error: "Add at least one photo first." }, { status: 400 });
  }
  try {
    const draft = await generateListingDraft(fileNames, notes);
    return NextResponse.json({ draft });
  } catch (e) {
    if (e instanceof AINotConfiguredError) return NextResponse.json({ error: e.message }, { status: 500 });
    if (e instanceof AIRefusalError) return NextResponse.json({ error: e.message }, { status: 422 });
    if (e instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in Railway → Variables (copy the whole key, starting with sk-ant-)." }, { status: 500 });
    }
    if (e instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "AI is busy, try again in a minute." }, { status: 429 });
    }
    if (e instanceof Anthropic.APIError) {
      if (e.status === 400 && /credit|billing/i.test(e.message)) {
        return NextResponse.json({ error: "Your Anthropic account is out of credit. Add credit at console.anthropic.com → Billing." }, { status: 402 });
      }
      return NextResponse.json({ error: `AI error (${e.status}): ${e.message}` }, { status: 502 });
    }
    console.error(e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "AI failed" }, { status: 500 });
  }
}
