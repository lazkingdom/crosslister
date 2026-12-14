// Depop adapter. Best-effort selectors; anything not filled is listed in the on-page banner.
(() => {
  const CL = window.CL;
  const CONDITION = {
    NEW_WITH_TAGS: /^brand new$/i,
    NEW_WITHOUT_TAGS: /^like new$/i,
    LIKE_NEW: /^like new$/i,
    GOOD: /^(used - )?good$/i,
    FAIR: /^(used - )?fair$/i,
  };

  const post = (msg) => {
    const item = msg.task.item;
    // Depop listings have no separate title: the description's first line acts as one.
    const description = [item.title, item.description].filter(Boolean).join("\n\n");
    return CL.standardPost(
      {
        site: "Depop",
        maxPhotos: 8,
        fields: [
          { name: "Description", selectors: ["textarea[name='description']", "#description", "textarea"], label: /description/i, value: description },
          { name: "Brand", selectors: ["input[name='brand']", "input[id*='brand' i]"], label: /^brand$/i, value: item.brand },
          { name: "Price", selectors: ["input[name='priceAmount']", "input[name='price']", "input[id*='price' i]"], label: /^(item )?price$/i, value: Math.round(item.price) },
        ],
        condition: {
          text: CONDITION[item.condition],
          open: () => CL.clickText(/^condition$/i, { selector: "label, button, [role='combobox'], div", timeout: 2000 }),
        },
        todo: ["Category", "Size", "Shipping"],
        finish: "Post",
      },
      msg,
    );
  };

  const delist = () => CL.standardDelist({ manual: "<b>delete this listing</b> (Edit → Delete)" });

  window.CL_ADAPTER = { post, delist };
})();
