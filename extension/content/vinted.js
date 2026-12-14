// Vinted adapter. Best-effort selectors; anything not filled is listed in the on-page banner.
(() => {
  const CL = window.CL;
  const CONDITION = {
    NEW_WITH_TAGS: /^new with tags$/i,
    NEW_WITHOUT_TAGS: /^new without tags$/i,
    LIKE_NEW: /^very good$/i,
    GOOD: /^good$/i,
    FAIR: /^satisfactory$/i,
  };

  const post = (msg) => {
    const item = msg.task.item;
    return CL.standardPost(
      {
        site: "Vinted",
        maxPhotos: 20,
        fields: [
          { name: "Title", selectors: ["input[name='title']", "#title", "input[data-testid*='title' i]"], label: /^title$/i, value: item.title.slice(0, 100) },
          {
            name: "Description",
            selectors: ["textarea[name='description']", "#description", "textarea"],
            label: /^describe|^description$/i,
            value: item.description || item.title,
          },
          { name: "Price", selectors: ["input[name='price']", "#price", "input[data-testid*='price' i]"], label: /^price$/i, value: Math.round(item.price) },
        ],
        condition: {
          text: CONDITION[item.condition],
          open: () => CL.clickText(/^condition$/i, { selector: "label, input, [role='button'], div", timeout: 2000 }),
        },
        todo: ["Category", "Brand", "Size", "Parcel size"],
        finish: "Upload",
      },
      msg,
    );
  };

  const delist = () => CL.standardDelist({ manual: "<b>delete this item</b> on Vinted" });

  window.CL_ADAPTER = { post, delist };
})();
