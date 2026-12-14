# Crosslister

List an item once, then post it to eBay, Poshmark, Mercari, Depop, Facebook Marketplace, Vinted, Grailed and Etsy from one place. When it sells on one site, it comes down everywhere else.

## What's in this repo

| Folder | What it is |
|---|---|
| `web/` | The web app (Next.js + Postgres). Inventory, AI listing writer, eBay integration, sales sync, analytics. |
| `extension/` | A Chrome extension that fills in Poshmark, Mercari, Depop, Facebook Marketplace, Vinted, Grailed and Etsy listing forms in your own logged-in browser, and removes listings when an item sells elsewhere. |

### Features (v0.1)

- **Inventory**: photos (up to 24), title, description, brand, size, color, condition, price, cost, quantity, tags, SKU.
- **AI listing writer**: upload photos and click *Write listing with AI*. Claude fills in title, description, details, tags and a suggested price range, and points out flaws to double-check.
- **eBay**: connect with eBay's official login. Items are posted through eBay's Inventory API (category auto-suggested), and can be ended from the app.
- **Poshmark & Mercari**: the extension opens the listing form, uploads the photos and fills in the fields. You pick category/size and click *List*. The extension saves the new listing's link automatically.
- **Auto-delist**: when an item sells (eBay sales are detected automatically, other sites can be marked sold with one click), every other listing for it is removed. eBay is removed through the API; Poshmark/Mercari through the extension.
- **Phone camera app**: open `/capture` on your phone (or scan the QR code on the *Phone app* page), pick or start an item and take photos. They upload straight to that item and appear on your computer automatically. Add it to your home screen to use it like an app.
- **Analytics**: items sold, revenue, profit after fees/shipping/cost, average days to sell, and sales per marketplace.

### How each marketplace is reached

| Marketplace | How | Status |
|---|---|---|
| eBay | Official API (server) | ✅ |
| Poshmark | Browser extension | ✅ (semi-automatic: you choose category/size and click List) |
| Mercari | Browser extension | ✅ (semi-automatic: you choose category/shipping and click List) |
| Depop | Browser extension | ✅ (semi-automatic: you choose category/size/shipping and click Post) |
| Facebook Marketplace | Browser extension | ✅ (semi-automatic: you choose category and click Publish) |
| Vinted | Browser extension | ✅ (semi-automatic; pick your country site in the extension popup) |
| Grailed | Browser extension | ✅ (semi-automatic: you choose category/designer/size and click Publish) |
| Etsy | Browser extension | ✅ (semi-automatic: you fill "About this listing", category, shipping profile; delisting = deactivate) |
| Etsy | Official API | planned |
| Depop, Facebook Marketplace, Vinted, Grailed | Browser extension | planned |

Poshmark and Mercari have no public API for posting listings, which is why the extension is needed. Their page layouts change from time to time; the field selectors are in `extension/content/<site>.js`. Anything the extension can't fill is listed in a banner on the page. **Their terms restrict automated activity**, so the extension deliberately leaves the final *List* click to you and does no automatic sharing or offers.

## Run it on your computer

You need [Node.js 20+](https://nodejs.org) and Postgres (easiest: [Docker Desktop](https://www.docker.com/products/docker-desktop/)).

```bash
docker compose up -d
```

```bash
cd web && npm install
```

```bash
cp .env.example .env
```

Edit `web/.env` (see below), then:

```bash
npx prisma migrate deploy
```

```bash
npm run dev
```

Open http://localhost:3000 and create an account.

### Settings in `web/.env`

| Setting | What to put |
|---|---|
| `DATABASE_URL` | Leave as is if you use the Docker database. |
| `APP_URL` | The address of the app. Must be a public **https** address for eBay to load your photos (see *Deploying*). |
| `ANTHROPIC_API_KEY` | For the AI listing writer. Create one at https://console.anthropic.com → API keys. |
| `EBAY_*` | See *Connect eBay*. |
| `CRON_SECRET` | Any long random string. |

### Connect eBay

1. Create a free account at https://developer.ebay.com and open **Application Keys**.
2. Start with the **Sandbox** keyset (test listings, no real money). Copy the *App ID* into `EBAY_CLIENT_ID` and the *Cert ID* into `EBAY_CLIENT_SECRET`.
3. Click **User Tokens → Get a Token from eBay via Your Application → Add eBay Redirect URL**. Set *Your auth accepted URL* to `https://YOUR-APP-ADDRESS/api/ebay/callback`. Copy the **RuName** it shows into `EBAY_RUNAME`.
4. In eBay Seller Hub (sandbox: https://sandbox.ebay.com) set up **Business policies**: shipping, payment and returns.
5. In the app, go to **Connections → Connect eBay**, then pick your policies and enter your ship-from ZIP code.
6. When you're ready for real listings, switch to the **Production** keyset and set `EBAY_ENV="production"`.

### Install the extension

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. In the app, go to **Connections → Generate extension token**.
4. Click the extension's icon, paste the app address and the token, then click **Save & test**.
5. Make sure you're logged in to Poshmark and Mercari in the same Chrome profile.

When you post an item to Poshmark or Mercari, the extension picks it up within a minute (or click **Check now**), opens the listing form and fills it in.

### Detect eBay sales automatically

Call the sync endpoint every 5–15 minutes. It detects new eBay sales (and delists the item elsewhere), and retries extension tasks that got stuck:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP-ADDRESS/api/cron/sync
```

On Vercel, use Vercel Cron; on a server, use `cron`.

## Deploying

Any Node host with Postgres works (Railway, Render, Fly.io, a VPS). Photos are stored in the database (resized to about 0.3–0.6 MB each before upload), so no disk or volume is needed. `UPLOAD_DIR` is only read for photos saved by older versions.

```bash
cd web && npm ci && npx prisma migrate deploy && npm run build && npm start
```

## Code map

```
web/prisma/schema.prisma           database tables
web/src/lib/crosslist.ts           post / delist / mark-sold logic (auto-delist lives here)
web/src/lib/marketplaces/ebay.ts   eBay OAuth, Inventory, Account, Fulfillment, Taxonomy APIs
web/src/lib/ai.ts                  AI listing writer (Claude, structured output)
web/src/lib/sync.ts                eBay sale detection
web/src/app/api/extension/*        endpoints the extension calls (token auth)
extension/background.js            task polling, tab handling
extension/content/*.js             form filling per marketplace
```

## Roadmap

- Etsy (official API), Depop, Facebook Marketplace, Vinted, Grailed
- Import existing listings from each marketplace
- Detect Poshmark/Mercari sales automatically through the extension
- Bulk actions, price drops and relisting
- Photo editing (background removal, cropping)
- Move photos to S3/R2 storage once the catalog grows large
