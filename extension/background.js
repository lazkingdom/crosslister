// Crosslister Helper — background service worker.
// Polls the Crosslister server for tasks, opens the marketplace page, and injects the
// form-filling script. State lives in chrome.storage so it survives the worker being stopped.

const MARKETPLACES = {
  POSHMARK: {
    createUrl: "https://poshmark.com/create-listing",
    editUrl: (id) => `https://poshmark.com/edit-listing/${id}`,
    script: "content/poshmark.js",
    // e.g. https://poshmark.com/listing/Blue-Denim-Jacket-64f1c2ab9e1d3f0012345678
    listingPattern: /^https:\/\/(www\.)?poshmark\.com\/listing\/(?:[^/?#]*-)?([a-f0-9]{24})/i,
  },
  MERCARI: {
    createUrl: "https://www.mercari.com/sell/",
    editUrl: (id) => `https://www.mercari.com/sell/edit/${id}/`,
    script: "content/mercari.js",
    // e.g. https://www.mercari.com/us/item/m12345678901/
    listingPattern: /^https:\/\/(www\.)?mercari\.com\/(?:us\/)?item\/(m\d+)/i,
  },
  DEPOP: {
    createUrl: "https://www.depop.com/products/create/",
    editUrl: (id) => `https://www.depop.com/products/edit/${id}/`,
    script: "content/depop.js",
    // e.g. https://www.depop.com/products/myshop-blue-denim-jacket-1a2b/
    listingPattern: /^https:\/\/(www\.)?depop\.com\/products\/(?!create|edit)([^/?#]+)/i,
  },
  FACEBOOK: {
    createUrl: "https://www.facebook.com/marketplace/create/item",
    editUrl: (id) => `https://www.facebook.com/marketplace/edit/?listing_id=${id}`,
    script: "content/facebook.js",
    // e.g. https://www.facebook.com/marketplace/item/1234567890123456/
    listingPattern: /^https:\/\/(www\.|web\.)?facebook\.com\/marketplace\/item\/(\d+)/i,
  },
  VINTED: {
    createUrl: (cfg) => `https://${cfg.vintedDomain}/items/new`,
    editUrl: (id, cfg) => `https://${cfg.vintedDomain}/items/${id}`,
    script: "content/vinted.js",
    // e.g. https://www.vinted.com/items/4567890123-blue-denim-jacket
    listingPattern: /^https:\/\/(www\.)?vinted\.[a-z.]+\/items\/(\d+)/i,
  },
  GRAILED: {
    createUrl: "https://www.grailed.com/sell/new",
    editUrl: (id) => `https://www.grailed.com/listings/${id}/edit`,
    script: "content/grailed.js",
    // e.g. https://www.grailed.com/listings/12345678-levi-s-denim-jacket
    listingPattern: /^https:\/\/(www\.)?grailed\.com\/listings\/(\d+)/i,
  },
  ETSY: {
    createUrl: "https://www.etsy.com/your/shops/me/listing-editor/create",
    // Etsy listings are deactivated from the Listings page in Shop Manager.
    editUrl: () => "https://www.etsy.com/your/shops/me/tools/listings",
    script: "content/etsy.js",
    // e.g. https://www.etsy.com/listing/1234567890/blue-denim-jacket
    listingPattern: /^https:\/\/(www\.)?etsy\.com\/(?:[a-z-]+\/)?listing\/(\d+)/i,
  },
};

const pick = (v, ...args) => (typeof v === "function" ? v(...args) : v);

const DEFAULTS = { appUrl: "https://crosslister-production-f1126be0.up.railway.app", token: "", enabled: true, vintedDomain: "www.vinted.com" };

async function getConfig() {
  const cfg = await chrome.storage.local.get(DEFAULTS);
  cfg.appUrl = (cfg.appUrl || "").replace(/\/$/, "");
  return cfg;
}

async function api(path, body) {
  const cfg = await getConfig();
  if (!cfg.token) throw new Error("No token set");
  const res = await fetch(`${cfg.appUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Server error ${res.status}`);
  return json;
}

// ---- Active task bookkeeping ----------------------------------------------------------
const getActive = async () => (await chrome.storage.session.get("active")).active || null;
const setActive = (active) => chrome.storage.session.set({ active });
const clearActive = () => chrome.storage.session.remove("active");

async function log(message) {
  const { logs = [] } = await chrome.storage.local.get("logs");
  logs.unshift(`${new Date().toLocaleTimeString()}  ${message}`);
  await chrome.storage.local.set({ logs: logs.slice(0, 30) });
}

async function finish(result, tabId) {
  const active = await getActive();
  if (!active) return;
  await clearActive();
  if (tabId && result.success && active.type === "POST") showSaved(tabId).catch(() => {});
  try {
    await api(`/api/extension/tasks/${active.taskId}/complete`, result);
    await log(`${active.type} ${active.marketplace}: ${result.success ? "done" : "failed — " + result.error}`);
  } catch (e) {
    await log(`Could not report result: ${e.message}`);
  }
  // Pick up the next task soon.
  setTimeout(poll, 3000);
}

// ---- Polling ----------------------------------------------------------------------------
async function poll() {
  const cfg = await getConfig();
  if (!cfg.enabled || !cfg.token) return;

  const active = await getActive();
  if (active) {
    // The user may have pasted the link on the Crosslister item page instead.
    try {
      const { status } = await api(`/api/extension/tasks/${active.taskId}`);
      if (status && status !== "CLAIMED") {
        await clearActive();
        await log(`${active.type} ${active.marketplace}: finished on the website`);
        if (active.tabId) showSaved(active.tabId).catch(() => {});
        setTimeout(poll, 3000);
        return;
      }
    } catch {
      // Older server or offline: keep waiting.
    }
    // Give up on a task after 20 minutes (the server re-queues it).
    if (Date.now() - active.startedAt > 20 * 60 * 1000) {
      await finish({ success: false, error: "Timed out waiting for the listing to finish" });
    }
    return;
  }

  let task;
  try {
    ({ task } = await api("/api/extension/tasks/claim", { marketplaces: Object.keys(MARKETPLACES) }));
  } catch (e) {
    await log(`Server: ${e.message}`);
    return;
  }
  if (!task) return;
  await run(task, cfg);
}

async function run(task, cfg) {
  const mp = MARKETPLACES[task.marketplace];
  let url;
  if (task.type === "POST") {
    url = pick(mp.createUrl, cfg);
  } else {
    const id = task.listing.externalId;
    if (!id && !task.listing.url) {
      await setActive({ taskId: task.id, type: task.type, marketplace: task.marketplace, startedAt: Date.now() });
      return finish({ success: false, error: "No listing link saved, so it can't be found to delist" });
    }
    url = id ? mp.editUrl(id, cfg) : task.listing.url;
  }

  const tab = await chrome.tabs.create({ url, active: true });
  await setActive({
    taskId: task.id,
    type: task.type,
    marketplace: task.marketplace,
    tabId: tab.id,
    startedAt: Date.now(),
    task,
    injected: false,
    createUrl: url,
  });
  await log(`${task.type} "${task.item.title}" on ${task.marketplace}`);
}

async function inject(tabId, active) {
  const mp = MARKETPLACES[active.marketplace];
  // Only photo links are passed; the page downloads them itself. Sending the photos
  // themselves can exceed Chrome's message size limit with many large photos.
  const imageUrls = active.type === "POST" ? active.task.item.images.slice(0, 20) : [];
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content/common.js", mp.script] });
  await chrome.tabs.sendMessage(tabId, {
    kind: "cl-run",
    type: active.type,
    task: active.task,
    imageUrls,
  });
}

async function toDataUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Photo download failed (${res.status})`);
  const blob = await res.blob();
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${blob.type || "image/jpeg"};base64,${btoa(bin)}`;
}

// ---- Tab lifecycle -----------------------------------------------------------------------
const pathOf = (u) => {
  try {
    const x = new URL(u);
    return x.host.replace(/^www\./, "") + x.pathname.replace(/\/$/, "");
  } catch {
    return u;
  }
};
const onCreatePage = (active, url) => !!active.createUrl && pathOf(url).startsWith(pathOf(active.createUrl));

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  const active = await getActive();
  if (!active || active.tabId !== tabId) return;
  const mp = MARKETPLACES[active.marketplace];

  // A successful post usually lands on the new listing's page.
  if (active.type === "POST" && info.url) {
    const m = info.url.match(mp.listingPattern);
    if (m) return finish({ success: true, externalId: m[2], url: info.url.split("?")[0] }, tabId);
  }
  // After confirming a delete, the site navigates away from the edit page.
  if (active.type === "DELIST" && active.confirming && info.url && !info.url.includes("/edit")) {
    return finish({ success: true });
  }

  // The form was filled and the site moved on to another page (e.g. the closet or a "shared" page):
  // look for the new listing there instead of filling the form again.
  const url = info.url || tab.url || "";
  if (active.type === "POST" && active.filled && url && !onCreatePage(active, url)) {
    if (info.status === "complete" || info.url) {
      if (active.lookingAt === url) return;
      await setActive({ ...active, lookingAt: url, injected: true });
      return lookForListing(tabId, url);
    }
    return;
  }

  // A full page load (e.g. after logging in) starts the form filling again.
  if (info.status === "loading" && active.injected && !active.confirming) {
    await setActive({ ...active, injected: false });
    return;
  }
  if (info.status === "complete" && !active.injected) {
    await setActive({ ...active, injected: true });
    try {
      await inject(tabId, active);
    } catch (e) {
      await finish({ success: false, error: `Could not start on page: ${e.message}` });
    }
  }
});

/** Runs in the page: find a link to the item that was just listed. */
function findListingLink(source, flags, title) {
  const re = new RegExp(source, flags);
  const words = String(title).toLowerCase().replace(/[^a-z0-9 ]+/g, "").split(/\s+/).filter((w) => w.length > 1).slice(0, 4);
  const score = (href, text) => {
    const h = href.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const t = (text || "").toLowerCase();
    return words.filter((w) => h.includes(w) || t.includes(w)).length;
  };
  const candidates = [
    { href: location.href, text: document.title },
    { href: document.querySelector("link[rel='canonical']")?.href || "", text: document.title },
    { href: document.querySelector("meta[property='og:url']")?.content || "", text: document.title },
    ...[...document.querySelectorAll("a[href]")].map((a) => ({ href: a.href, text: a.textContent || a.title || "" })),
  ];
  let best = null;
  for (const c of candidates) {
    if (!c.href || !re.test(c.href)) continue;
    const s = score(c.href, c.text);
    if (!best || s > best.s) best = { href: c.href, s };
  }
  const need = Math.min(2, words.length);
  return best && best.s >= need ? best.href : null;
}

async function lookForListing(tabId, url) {
  const active = await getActive();
  if (!active) return;
  const mp = MARKETPLACES[active.marketplace];
  // Pages draw their content a moment after loading, so look a few times.
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const now = await getActive();
    if (!now || now.taskId !== active.taskId || now.lookingAt !== url) return;
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId },
        func: findListingLink,
        args: [mp.listingPattern.source, mp.listingPattern.flags, active.task.item.title],
      });
      const m = result && result.match(mp.listingPattern);
      if (m) return finish({ success: true, externalId: m[2], url: result.split(/[?#]/)[0] }, tabId);
    } catch {
      // The page is still loading, or it's one we can't reach; try again shortly.
    }
  }
  // Couldn't spot it: ask for the link, with a box right on the page.
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content/common.js"] });
    await chrome.scripting.executeScript({ target: { tabId }, func: () => window.CL.linkBanner() });
  } catch {
    // ignore
  }
}

async function showSaved(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content/common.js"] });
  await chrome.scripting.executeScript({
    target: { tabId },
    func: () => window.CL.banner("Saved ✓ Crosslister now shows this item as listed here. You can close this tab."),
  });
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const active = await getActive();
  if (active && active.tabId === tabId) {
    if (active.type === "DELIST" && active.confirming) return finish({ success: true });
    await finish({ success: false, error: "The tab was closed before finishing" });
  }
});

// ---- Messages from content scripts and the popup -----------------------------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const active = await getActive();
    switch (msg.kind) {
      case "cl-result": // { success, externalId?, url?, error? }
        if (active && sender.tab?.id === active.tabId) await finish(msg.result);
        break;
      case "cl-confirming-delete":
        if (active) await setActive({ ...active, confirming: true, confirmingAt: Date.now() });
        break;
      case "cl-manual-link": {
        // The user pasted the listing link into the box on the page.
        if (!active) {
          sendResponse({ error: "Nothing is being posted right now. Paste the link on the item's page in Crosslister instead." });
          return;
        }
        const raw = String(msg.url).trim();
        const link = (raw.match(/https?:\/\/\S+/) || [raw])[0];
        if (/posh\.mk|bit\.ly/i.test(link)) {
          sendResponse({ error: "That's a short share link. Open it, then copy the address from the address bar." });
          return;
        }
        const m = link.match(MARKETPLACES[active.marketplace].listingPattern);
        if (!m) {
          sendResponse({ error: "That doesn't look like a link to a listing. Open your listing and copy the address from the address bar." });
          return;
        }
        await finish({ success: true, externalId: m[2], url: link.split(/[?#]/)[0] }, sender.tab?.id);
        sendResponse({ ok: true });
        return;
      }
      case "cl-filled":
        // The form is filled; from now on a page change means the user is finishing up.
        if (active && sender.tab?.id === active.tabId) await setActive({ ...active, filled: true });
        break;
      case "cl-photo": {
        // One listing photo for the page that's filling in a form.
        try {
          sendResponse({ dataUrl: await toDataUrl(msg.url) });
        } catch (e) {
          sendResponse({ error: e.message });
        }
        return;
      }
      case "cl-retry":
        // Run the form filling again on the same tab (e.g. after logging in).
        if (active && sender.tab?.id === active.tabId) {
          try {
            await inject(active.tabId, active);
          } catch (e) {
            await log(`Retry failed: ${e.message}`);
          }
        }
        break;
      case "cl-poll-now":
        await poll();
        break;
      case "cl-skip":
        if (active) await finish({ success: false, error: "Skipped by user" });
        break;
    }
    sendResponse({ ok: true });
  })();
  return true;
});

// ---- Schedule ---------------------------------------------------------------------------
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("poll", { periodInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("poll", { periodInMinutes: 1 }));
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== "poll") return;
  const active = await getActive();
  // Delete confirmed but no navigation seen: assume it worked after 30s.
  if (active?.confirming && Date.now() - active.confirmingAt > 30000) await finish({ success: true });
  await poll();
});
