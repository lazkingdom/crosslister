// Etsy adapter (listing editor in Shop Manager). Best-effort selectors; the rest is listed in the banner.
(() => {
  const CL = window.CL;

  const post = (msg) => {
    const item = msg.task.item;
    return CL.standardPost(
      {
        site: "Etsy",
        maxPhotos: 10,
        photoSelectors: ["input[type='file'][name*='listing-media' i]", "input[type='file'][accept*='image']", "input[type='file']"],
        fields: [
          { name: "Title", selectors: ["#listing-title-input", "input[name='title']"], label: /^title/i, value: item.title.slice(0, 140) },
          {
            name: "Description",
            selectors: ["#listing-description-textarea", "textarea[name='description']"],
            label: /^description/i,
            value: item.description || item.title,
          },
          { name: "Price", selectors: ["#listing-price-input", "input[name='price']"], label: /^price/i, value: item.price },
          { name: "Quantity", selectors: ["#listing-quantity-input", "input[name='quantity']"], label: /^quantity/i, value: item.quantity || 1 },
          { name: "SKU", selectors: ["#listing-sku-input", "input[name='sku']"], label: /^sku/i, value: item.sku },
        ],
        todo: ["Category", "About this listing (who made it, what is it, when was it made)", "Shipping profile"],
        finish: "Publish",
      },
      msg,
    );
  };

  // Etsy has no delete button in the editor; the user deactivates it on the Listings page.
  const delist = () =>
    CL.standardDelist({
      manualOnly: true,
      manual: "<b>deactivate this listing</b>: tick it on this Listings page, then click <b>Deactivate</b>",
    });

  window.CL_ADAPTER = { post, delist };
})();
