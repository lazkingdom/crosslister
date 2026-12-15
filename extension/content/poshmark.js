// Poshmark adapter. Selectors are best-effort: Poshmark changes its markup from time to time.
// Anything that can't be filled automatically is listed in the on-page banner for the user.
(() => {
  const CL = window.CL;

  const CONDITION_NWT = { NEW_WITH_TAGS: true };

  async function post({ task, images }) {
    const item = task.item;
    const missing = [];

    const photoInput = await CL.waitFor(["input[type='file'][accept*='image']", "input[type='file']"], { timeout: 20000 });
    if (!photoInput) throw new Error("Poshmark listing form not found — are you logged in?");
    if (!(await CL.uploadImages(photoInput, images))) missing.push("Photos");
    await CL.sleep(1500);
    // Poshmark may open a photo cropper; accept it.
    await CL.clickText(/^(apply|done|save)$/i, { selector: "button", timeout: 3000 });

    await CL.fill("Title", ["input[data-vv-name='title']", "input[name='title']", "input[placeholder*='selling' i]"], /^title$/i, item.title.slice(0, 80), missing);
    await CL.fill("Description", ["textarea[data-vv-name='description']", "textarea[name='description']", "textarea"], /description/i, item.description || item.title, missing);
    await CL.fill("Brand", ["input[data-vv-name='brand']", "input[placeholder*='brand' i]"], /brand/i, item.brand, missing);
    if (item.brand) {
      await CL.sleep(800);
      // Pick the first brand suggestion if one shows up.
      document.querySelector("[class*='dropdown'] li, [role='option']")?.click();
    }
    await CL.fill("Original price", ["input[data-vv-name='originalPrice']", "input[name='originalPrice']"], /original price/i, item.originalPrice ? Math.round(item.originalPrice) : null, missing);
    await CL.fill("Listing price", ["input[data-vv-name='listingPrice']", "input[name='listingPrice']"], /listing price/i, Math.round(item.price), missing);
    await CL.fill("SKU", ["input[data-vv-name='sku']", "input[name='sku']"], /sku/i, item.sku, missing);

    if (CONDITION_NWT[item.condition]) {
      // "New With Tags?" Yes/No toggle
      await CL.clickText(/^yes$/i, { selector: "button, label, [role='radio']", timeout: 2000 });
    }

    // Category, size and color use multi-level pickers that depend on each other; the user picks them.
    const todo = ["Category", "Size", ...(item.color ? [`Color (${CL.esc(item.color)})`] : []), ...missing];

    CL.banner(
      `Filled what I could for <b>${CL.esc(item.title)}</b>.<br>Please set: <b>${todo.join(", ")}</b>, then click <b>Next</b> and <b>List This Item</b>.` +
        `<br><small>When it's live I'll save the link by myself. If I can't find it, I'll show a box here to paste it.</small>`,
      [
        { label: "I listed it — paste link", onClick: CL.askForLink },
        { label: "Skip", onClick: CL.skip },
      ],
    );
  }

  async function delist() {
    // We're on the edit-listing page. Poshmark offers "Delete Listing" at the bottom.
    await CL.sleep(1500);
    const clicked = await CL.clickText(/^delete listing$/i, { timeout: 10000 });
    if (clicked) {
      await CL.sleep(800);
      chrome.runtime.sendMessage({ kind: "cl-confirming-delete" });
      if (await CL.clickText(/^(yes|delete|confirm)$/i, { selector: "button", timeout: 5000 })) return;
    }
    CL.banner("This item sold elsewhere. Please <b>delete this listing</b> (Edit → Delete Listing).", [
      {
        label: "Done, it's deleted",
        primary: true,
        onClick: () => CL.report({ success: true }),
      },
      { label: "Skip", onClick: CL.skip },
    ]);
  }

  window.CL_ADAPTER = { post, delist };
})();
