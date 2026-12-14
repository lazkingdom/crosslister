// Facebook Marketplace adapter. Facebook's form uses labelled fields (aria-label), filled best-effort.
(() => {
  const CL = window.CL;
  const CONDITION = {
    NEW_WITH_TAGS: /^new$/i,
    NEW_WITHOUT_TAGS: /^new$/i,
    LIKE_NEW: /^used - like new$/i,
    GOOD: /^used - good$/i,
    FAIR: /^used - fair$/i,
  };

  const post = (msg) => {
    const item = msg.task.item;
    return CL.standardPost(
      {
        site: "Facebook Marketplace",
        maxPhotos: 10,
        fields: [
          { name: "Title", selectors: ["label[aria-label='Title'] input"], label: /^title$/i, value: item.title.slice(0, 99) },
          { name: "Price", selectors: ["label[aria-label='Price'] input"], label: /^price$/i, value: Math.round(item.price) },
          {
            name: "Description",
            selectors: ["label[aria-label='Description'] textarea", "textarea"],
            label: /^description$/i,
            value: item.description || item.title,
          },
        ],
        condition: {
          text: CONDITION[item.condition],
          open: () => CL.clickText(/^condition$/i, { selector: "label, [role='combobox'], span", timeout: 2000 }),
          selector: "[role='option'], [role='menuitem'], span",
        },
        todo: ["Category", "Location (if asked)"],
        finish: "Next</b> and then <b>Publish",
      },
      msg,
    );
  };

  const delist = () =>
    CL.standardDelist({
      deleteText: /^delete( listing)?$/i,
      manual: "<b>delete this listing</b> (or mark it as sold) on Facebook",
    });

  window.CL_ADAPTER = { post, delist };
})();
