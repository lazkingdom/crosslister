// Grailed adapter. Best-effort selectors; anything not filled is listed in the on-page banner.
(() => {
  const CL = window.CL;
  const CONDITION = {
    NEW_WITH_TAGS: /^new\/never worn$/i,
    NEW_WITHOUT_TAGS: /^new\/never worn$/i,
    LIKE_NEW: /^gently used$/i,
    GOOD: /^used$/i,
    FAIR: /^(used|very worn)$/i,
  };

  const post = (msg) => {
    const item = msg.task.item;
    return CL.standardPost(
      {
        site: "Grailed",
        maxPhotos: 20,
        fields: [
          { name: "Designer", selectors: ["input[name='designer']", "input[placeholder*='designer' i]"], label: /^designer/i, value: item.brand },
          { name: "Item name", selectors: ["input[name='title']", "input[placeholder*='item name' i]"], label: /^item name|^title$/i, value: item.title.slice(0, 60) },
          { name: "Color", selectors: ["input[name='color']"], label: /^color$/i, value: item.color },
          {
            name: "Description",
            selectors: ["textarea[name='description']", "textarea"],
            label: /^description$/i,
            value: item.description || item.title,
          },
          { name: "Price", selectors: ["input[name='price']", "input[placeholder*='price' i]"], label: /^price$/i, value: Math.round(item.price) },
        ],
        condition: {
          text: CONDITION[item.condition],
          open: () => CL.clickText(/^condition$/i, { selector: "label, select, [role='combobox'], div", timeout: 2000 }),
        },
        todo: ["Department & category", "Designer (pick from the list)", "Size", "Shipping"],
        finish: "Publish",
      },
      msg,
    );
  };

  const delist = () => CL.standardDelist({ deleteText: /^delete( listing)?$/i, manual: "<b>delete this listing</b> (Edit → Delete)" });

  window.CL_ADAPTER = { post, delist };
})();
