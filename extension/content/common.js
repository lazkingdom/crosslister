// Shared helpers for the marketplace form-filling scripts.
// Injected on demand by background.js; safe to inject more than once.
(() => {
  if (window.CL) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Photo upload inputs are usually hidden behind a styled button, so they count as "visible".
  const visible = (el) =>
    el && !el.disabled && (el.offsetParent !== null || (el.tagName === "INPUT" && el.type === "file"));

  /** Find the first visible element matching any selector, or a field whose label matches `label`. */
  function find(selectors = [], label) {
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) if (visible(el)) return el;
    }
    if (label) {
      for (const lab of document.querySelectorAll("label, [class*='label' i]")) {
        if (!label.test(lab.textContent.trim())) continue;
        const forId = lab.getAttribute("for");
        const target =
          (forId && document.getElementById(forId)) ||
          lab.querySelector("input, textarea, select") ||
          lab.parentElement?.querySelector("input, textarea, select");
        if (visible(target)) return target;
      }
    }
    return null;
  }

  async function waitFor(selectors, { label, timeout = 15000 } = {}) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const el = find(selectors, label);
      if (el) return el;
      await sleep(300);
    }
    return null;
  }

  /** Set a value so React/Vue notice it (they ignore plain `el.value = x`). */
  function setValue(el, value) {
    if (!el || value === null || value === undefined) return false;
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter ? setter.call(el, String(value)) : (el.value = String(value));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
    return true;
  }

  async function fill(name, selectors, label, value, missing) {
    if (value === null || value === undefined || value === "") return;
    const el = await waitFor(selectors, { label, timeout: 4000 });
    if (!setValue(el, value)) missing.push(name);
    await sleep(150);
  }

  function dataUrlToFile(dataUrl, i) {
    const [meta, b64] = dataUrl.split(",");
    const type = meta.match(/data:(.*?);/)?.[1] || "image/jpeg";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
    return new File([bytes], `photo-${i + 1}.${type.split("/")[1] || "jpg"}`, { type });
  }

  /** Download a listing photo, shrinking it if it's very large (marketplaces resize anyway). */
  async function loadPhoto(url, i) {
    // The extension's background downloads it (no page security rules apply there) and hands
    // over one photo at a time, which stays well under Chrome's message size limit.
    const reply = await chrome.runtime.sendMessage({ kind: "cl-photo", url });
    if (!reply?.dataUrl) throw new Error(reply?.error || "Photo download failed");
    let blob = dataUrlToFile(reply.dataUrl, i);
    if (blob.size > 1.5 * 1024 * 1024 && typeof createImageBitmap === "function") {
      try {
        const bmp = await createImageBitmap(blob);
        const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bmp.width * scale);
        canvas.height = Math.round(bmp.height * scale);
        canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
        blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.88));
      } catch {
        /* keep the original */
      }
    }
    const type = blob.type || "image/jpeg";
    return new File([blob], `photo-${i + 1}.${type.split("/")[1] || "jpg"}`, { type });
  }

  /** Put photos into a file input as if the user had picked them. Accepts Files or data URLs. */
  async function uploadImages(input, photos) {
    if (!input || !photos.length) return false;
    const dt = new DataTransfer();
    photos.forEach((p, i) => dt.items.add(typeof p === "string" ? dataUrlToFile(p, i) : p));
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  /** Find a clickable element by its visible text. */
  function byText(regex, selector = "button, a, [role='button'], label, li, span, div") {
    const els = [...document.querySelectorAll(selector)].filter(
      (el) => visible(el) && regex.test(el.textContent.trim()) && el.children.length < 4,
    );
    // Prefer the most specific (shortest text) match.
    return els.sort((a, b) => a.textContent.length - b.textContent.length)[0] || null;
  }

  async function clickText(regex, { selector, timeout = 6000 } = {}) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const el = byText(regex, selector);
      if (el) {
        el.click();
        return true;
      }
      await sleep(300);
    }
    return false;
  }

  function report(result) {
    chrome.runtime.sendMessage({ kind: "cl-result", result });
  }

  /** On-page banner telling the user what's left to do, with action buttons. */
  function banner(html, buttons = [], isError = false) {
    document.getElementById("cl-banner")?.remove();
    const box = document.createElement("div");
    box.id = "cl-banner";
    box.style.cssText =
      `position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:380px;background:${isError ? "#991b1b" : "#064e3b"};color:#fff;` +
      "font:14px/1.45 system-ui,sans-serif;padding:14px 16px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.3)";
    box.innerHTML = `<div style="font-weight:600;margin-bottom:6px">Crosslister</div><div>${html}</div>`;
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;margin-top:10px;flex-wrap:wrap";
    for (const b of buttons) {
      const btn = document.createElement("button");
      btn.textContent = b.label;
      btn.style.cssText =
        "border:0;border-radius:8px;padding:6px 10px;cursor:pointer;font:inherit;" +
        (b.primary ? "background:#10b981;color:#fff" : "background:#fff;color:#064e3b");
      btn.onclick = b.onClick;
      row.appendChild(btn);
    }
    box.appendChild(row);
    document.body.appendChild(box);
  }

  /** Ask for the listing link with a box right on the page (used when it can't be spotted automatically). */
  function askForLink() {
    linkBanner("Paste the link to your new listing and click <b>Save</b>.");
  }

  function linkBanner(text) {
    banner(
      (text ||
        "Did you finish listing it? I couldn't spot the new listing on this page.<br>Open your listing, copy the address from the address bar, paste it here and click <b>Save</b>.") +
        '<div style="display:flex;gap:6px;margin-top:8px"><input id="cl-link" placeholder="https://…" style="flex:1;min-width:0;border:0;border-radius:8px;padding:6px 8px;font:inherit;color:#111;background:#fff"></div>' +
        '<div id="cl-link-error" style="color:#fecaca;margin-top:4px"></div>',
      [
        { label: "Save", primary: true, onClick: saveLink },
        { label: "Skip", onClick: skip },
      ],
    );
    const input = document.getElementById("cl-link");
    input.addEventListener("keydown", (e) => {
      e.stopPropagation(); // keep the site's own keyboard shortcuts out of the way
      if (e.key === "Enter") saveLink();
    });
    input.focus();
  }

  function saveLink() {
    const url = document.getElementById("cl-link")?.value.trim();
    const err = document.getElementById("cl-link-error");
    if (!url) {
      if (err) err.textContent = "Paste the link first.";
      return;
    }
    chrome.runtime.sendMessage({ kind: "cl-manual-link", url }, (res) => {
      if (res?.error) {
        if (err) err.textContent = res.error;
      } else {
        banner("Saved ✓ Crosslister now shows this item as listed here. You can close this tab.");
      }
    });
  }

  const skip = () => chrome.runtime.sendMessage({ kind: "cl-skip" });

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  /**
   * Standard "fill the listing form" flow shared by the simpler site adapters.
   * cfg: { site, photoSelectors?, maxPhotos, fields: [{ name, selectors, label, value }],
   *        afterPhotos?(), condition?: { text: RegExp, open?(): Promise, selector? }, todo: string[], finish: string }
   */
  async function standardPost(cfg, { task, images }) {
    const item = task.item;
    const missing = [];
    const photoInput = await waitFor(cfg.photoSelectors || ["input[type='file'][accept*='image']", "input[type='file']"], { timeout: 25000 });
    if (!photoInput) throw new Error(`${cfg.site} listing form not found. Are you logged in?`);
    if (!(await uploadImages(photoInput, images.slice(0, cfg.maxPhotos)))) missing.push("Photos");
    await sleep(2000);
    if (cfg.afterPhotos) await cfg.afterPhotos();

    for (const f of cfg.fields) await fill(f.name, f.selectors, f.label, f.value, missing);

    if (cfg.condition?.text) {
      if (cfg.condition.open) await cfg.condition.open();
      const ok = await clickText(cfg.condition.text, {
        selector: cfg.condition.selector || "label, button, [role='radio'], [role='option'], li, span",
        timeout: 3000,
      });
      if (!ok) missing.push("Condition");
    }

    const todo = [...cfg.todo, ...missing];
    banner(
      `Filled what I could for <b>${esc(item.title)}</b>.<br>Please set: <b>${todo.join(", ")}</b>, then click <b>${cfg.finish}</b>.` +
        `<br><small>If the listing link isn't saved automatically, use "paste link" below.</small>`,
      [
        { label: "I listed it: paste link", onClick: askForLink },
        { label: "Skip", onClick: skip },
      ],
    );
  }

  /** Standard delist flow: click Delete on the edit page and confirm, or ask the user to do it. */
  async function standardDelist(cfg) {
    await sleep(2000);
    if (cfg.open) await cfg.open();
    const clicked = !cfg.manualOnly && await clickText(cfg.deleteText || /^delete( listing| item)?$/i, { selector: "button, a, [role='button'], [role='menuitem']", timeout: 10000 });
    if (clicked) {
      await sleep(800);
      chrome.runtime.sendMessage({ kind: "cl-confirming-delete" });
      if (await clickText(cfg.confirmText || /^(yes|delete|confirm)( listing| item|, delete)?$/i, { selector: "button, [role='button']", timeout: 5000 })) return;
    }
    banner(`This item sold elsewhere. Please ${cfg.manual}.`, [
      { label: "Done, it's removed", primary: true, onClick: () => report({ success: true }) },
      { label: "Skip", onClick: skip },
    ]);
  }

  window.CL = {
    sleep, find, waitFor, setValue, fill, uploadImages, byText, clickText, report, banner, askForLink, linkBanner, skip, esc,
    standardPost, standardDelist,
  };

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.kind !== "cl-run" || !window.CL_ADAPTER) return;
    const fn = msg.type === "POST" ? window.CL_ADAPTER.post : window.CL_ADAPTER.delist;
    (async () => {
      banner("Starting… filling in this listing.");
      if (msg.imageUrls) {
        banner(`Getting ${msg.imageUrls.length} photo(s) ready…`);
        msg.images = [];
        for (let i = 0; i < msg.imageUrls.length; i++) msg.images.push(await loadPhoto(msg.imageUrls[i], i));
        document.getElementById("cl-banner")?.remove();
      }
      await fn(msg);
      // Tell the helper the form is filled, so it watches for the finished listing from here on.
      if (msg.type === "POST") chrome.runtime.sendMessage({ kind: "cl-filled" });
    })().catch((e) => {
      const error = e?.message || String(e);
      // Say what went wrong on the page too, instead of failing silently.
      banner(
        `<b>Couldn't fill in this page:</b> ${esc(error)}<br><small>If you're not logged in, log in and use Try again. You can also fill it in yourself and paste the link.</small>`,
        [
          { label: "Try again", primary: true, onClick: () => { document.getElementById("cl-banner")?.remove(); chrome.runtime.sendMessage({ kind: "cl-retry" }); } },
          { label: "I listed it: paste link", onClick: askForLink },
          { label: "Skip", onClick: skip },
        ],
        true,
      );
    });
  });
})();
