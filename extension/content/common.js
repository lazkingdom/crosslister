// Shared helpers for the marketplace form-filling scripts.
// Injected on demand by background.js; safe to inject more than once.
(() => {
  if (window.CL) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const visible = (el) => el && el.offsetParent !== null && !el.disabled;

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

  /** Put photos into a file input as if the user had picked them. */
  async function uploadImages(input, dataUrls) {
    if (!input || !dataUrls.length) return false;
    const dt = new DataTransfer();
    dataUrls.forEach((d, i) => dt.items.add(dataUrlToFile(d, i)));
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
  function banner(html, buttons = []) {
    document.getElementById("cl-banner")?.remove();
    const box = document.createElement("div");
    box.id = "cl-banner";
    box.style.cssText =
      "position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:380px;background:#064e3b;color:#fff;" +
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

  /** Ask the user to paste the listing link if the URL could not be detected automatically. */
  function askForLink() {
    const url = prompt("Paste the link to your new listing:");
    if (!url) return;
    chrome.runtime.sendMessage({ kind: "cl-manual-link", url }, (res) => {
      if (res?.error) alert(res.error);
    });
  }

  const skip = () => chrome.runtime.sendMessage({ kind: "cl-skip" });

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  window.CL = { sleep, find, waitFor, setValue, fill, uploadImages, byText, clickText, report, banner, askForLink, skip, esc };

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.kind !== "cl-run" || !window.CL_ADAPTER) return;
    const fn = msg.type === "POST" ? window.CL_ADAPTER.post : window.CL_ADAPTER.delist;
    Promise.resolve(fn(msg)).catch((e) => report({ success: false, error: e?.message || String(e) }));
  });
})();
