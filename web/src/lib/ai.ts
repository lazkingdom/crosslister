import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { readImage } from "./storage";

// Created on first use so a missing key gives a clear message instead of crashing the route.
let client: Anthropic | null = null;
export class AINotConfiguredError extends Error {}
/** The API key, forgiving common slips: extra spaces or quotes, or a slightly different name. */
export function findAnthropicKey(): { key: string | null; name: string | null } {
  const wanted = ["ANTHROPIC_API_KEY", "ANTHROPIC_KEY", "CLAUDE_API_KEY", "CLAUDE_KEY"];
  for (const [name, value] of Object.entries(process.env)) {
    const clean = name.trim().toUpperCase().replace(/[\s-]+/g, "_");
    if (!wanted.includes(clean) || !value) continue;
    const key = value.trim().replace(/^["']|["']$/g, "").trim();
    if (key) return { key, name };
  }
  return { key: null, name: null };
}

function getClient() {
  const { key } = findAnthropicKey();
  if (!key) {
    throw new AINotConfiguredError(
      "The AI writer can't find its key. In Railway, open the crosslister service (not Postgres) → Variables, add ANTHROPIC_API_KEY with your key, and let it redeploy.",
    );
  }
  return (client ??= new Anthropic({ apiKey: key }));
}

export const ListingDraftSchema = z.object({
  title: z.string().describe("Marketplace title, max 80 characters, keyword-rich: brand, item type, key details, size"),
  description: z.string().describe("Friendly, honest description with measurements placeholders, materials, flaws"),
  brand: z.string().nullable(),
  category: z.string().describe("Plain-English category, e.g. 'Women > Tops > Blouses'"),
  size: z.string().nullable(),
  color: z.string().nullable(),
  condition: z.enum(["NEW_WITH_TAGS", "NEW_WITHOUT_TAGS", "LIKE_NEW", "GOOD", "FAIR"]),
  material: z.string().nullable(),
  style: z.string().nullable(),
  tags: z.array(z.string()).describe("5-10 search keywords"),
  priceLowUsd: z.number(),
  priceHighUsd: z.number(),
  priceRecommendedUsd: z.number(),
  pricingNote: z.string().describe("One sentence on why this price"),
  flaws: z.array(z.string()).describe("Visible flaws or things the seller should double-check"),
});

export type ListingDraft = z.infer<typeof ListingDraftSchema>;

const SYSTEM = `You are an expert reseller who writes listings for eBay, Poshmark and Mercari.
Look closely at the photos (tags, labels, logos, fabric, wear) and write a listing that sells.
- Only state brand, size or material if you can see it or the seller's notes say it; otherwise return null.
- Be honest about condition and point out visible flaws.
- Titles: max 80 characters, no ALL CAPS, no emojis, no "L@@K".
- Descriptions: short paragraphs, then a bullet list of details. End with a line inviting questions. Leave "[measure]" placeholders for measurements you cannot see.
- Price for a quick sale on resale marketplaces in USD, based on typical sold prices for similar items.`;

export class AIRefusalError extends Error {}

export async function generateListingDraft(imageFileNames: string[], notes?: string): Promise<ListingDraft> {
  if (imageFileNames.length === 0) throw new Error("Add at least one photo first.");

  const images = await Promise.all(imageFileNames.slice(0, 8).map((f) => readImage(f)));
  const content: Anthropic.Beta.BetaContentBlockParam[] = images.map((img) => ({
    type: "image",
    source: { type: "base64", media_type: img.mediaType, data: img.data.toString("base64") },
  }));
  content.push({
    type: "text",
    text: notes?.trim()
      ? `Seller's notes: ${notes.trim()}\n\nWrite the listing for this item.`
      : "Write the listing for this item.",
  });

  const response = await getClient().beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    system: SYSTEM,
    messages: [{ role: "user", content }],
    output_config: { effort: "medium", format: betaZodOutputFormat(ListingDraftSchema) },
    // If the model declines, the API retries on Anthropic's recommended fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });

  if (response.stop_reason === "refusal") {
    throw new AIRefusalError("The AI declined to describe these photos. Please fill in the listing manually.");
  }
  if (!response.parsed_output) throw new Error("The AI response could not be read. Please try again.");
  return response.parsed_output;
}
