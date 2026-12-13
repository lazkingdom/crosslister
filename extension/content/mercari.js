// Mercari adapter. Selectors are best-effort: Mercari changes its markup from time to time.
// Anything that can't be filled automatically is listed in the on-page banner for the user.
(() => {
  const CL = window.CL;

  const CONDITION_TEXT = {
    NEW_WITH_TAGS: /^new$/i,
    NEW_WITHOUT_TAGS: /^like new$/i,
    LIKE_NEW: /^like new$/i,
    GOOD: /^good$/i,
    FAIR: /^fair$/i,
  };

  async function post({ task, images }) {
    const item = task.item;
    const missing = [];

    const photoInput = await CL.waitFor(["input[type='file'][accept*='image']", "input[type='file']"], { timeout: 20000 });
    if (!photoInput) throw new Error("Mercari listing form not found — are you logged in?");
    if (!(await CL.uploadImages(photoInput, images.slice(0, 12)))) missing.push("Photos");
    await CL.sleep(1500);

    await CL.fill("Title", ["input[data-testid='Title']", "input[name='name']", "input[placeholder*='brand, model' i]"], /^title$/i, item.title.slice(0, 80), missing);
    await CL.fill("Description", ["textarea[data-testid='Description']", "textarea[name='description']", "textarea"], /description/i, item.description || item.title, missing);
    await CL.fill("Brand", ["input[data-testid='Brand']", "input[name='brand']", "input[placeholder*='brand' i]"], /^brand$/i, item.brand, missing);
    if (item.brand) {
      await CL.sleep(800);
      document.querySelector("[role='listbox'] [role='option'], [data-testid*='BrandOption']")?.click();
    }

    const cond = CONDITION_TEXT[item.condition];
    if (cond && !(await CL.clickText(cond, { selector: "label, button, [role='radio'], [data-testid*='Condition'] *", timeout: 3000 }))) {
      missing.push("Condition");
    }

    await CL.fill("Price", ["input[data-testid='Price']", "input[name='price']"], /^(listing )?price$/i, Math.round(item.price), missing);

    const todo = ["Category", "Size (if asked)", "Shipping", ...missing];
    CL.banner(
      `Filled what I could for <b>${CL.esc(item.title)}</b>.<br>Please set: <b>${todo.join(", ")}</b>, then click <b>List</b>.` +
        `<br><small>I'll save the listing link automatically once it's live.</small>`,
      [
        { label: "I listed it — paste link", onClick: CL.askForLink },
        { label: "Skip", onClick: CL.skip },
      ],
    );
  }

  async function delist() {
    await CL.sleep(1500);
    const clicked = await CL.clickText(/^delete( listing)?$/i, { selector: "button, a", timeout: 10000 });
    if (clicked) {
      await CL.sleep(800);
      chrome.runtime.sendMessage({ kind: "cl-confirming-delete" });
      if (await CL.clickText(/^(yes|delete|confirm)( listing)?$/i, { selector: "button", timeout: 5000 })) return;
    }
    CL.banner("This item sold elsewhere. Please <b>delete or deactivate this listing</b>.", [
      { label: "Done, it's removed", primary: true, onClick: () => CL.report({ success: true }) },
      { label: "Skip", onClick: CL.skip },
    ]);
  }

  window.CL_ADAPTER = { post, delist };
})();
