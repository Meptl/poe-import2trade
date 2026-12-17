// Executed in the page's MAIN world by chrome.scripting; keep dependencies local.
function applyTradeFilters({ itemClass, stats, clear }) {
  const provides = document.querySelector("#trade")?.__vue_app__?._context.provides;
  const store = provides?.store;
  const data = provides?.static_;
  const entries = data?.knownStats?.find(group => group.id === "explicit")?.entries;
  const pseudoIds = new Set(data?.knownStats?.find(group => group.id === "pseudo")?.entries?.map(({ id }) => id));
  const categories = data?.propertyFilters?.find(group => group.id === "type_filters")
    ?.filters.find(filter => filter.id === "category")?.option.options;
  if (!store || !entries?.length || !categories?.length) {
    return { error: "Trade filters are unavailable. Wait for the search page to load and try again." };
  }
  if (data.realm !== "poe2" || store.state.persistent.tab !== "search") {
    return { error: "Open Search Listed Items on PoE 2 Trade first." };
  }

  const className = itemClass?.replace(/^(One|Two) Hand /, "$1-Handed ")
    .replace(/([Ss])taves$/, "$1taff").replace(/^Foci$/, "Focus");
  const category = categories.find(({ text }) => text === className)
    ?? categories.find(({ text }) => `${text.replace(/^Any /, "")}s` === className);

  // Different IDs can share a label or differ only by a locality suffix.
  const byText = new Map();
  for (const { id, humanText, weights, countLabels } of stats) {
    if (id) continue;
    for (const text of countLabels ?? (weights ? Object.keys(weights) : [humanText])) {
      byText.set(text, []);
      if (text.includes("% reduced ")) byText.set(text.replace("% reduced ", "% increased "), []);
    }
  }
  for (const { id, text } of entries) {
    const label = text.replace(/ \((Local|Global|Jewel)\)$/, "");
    byText.get(label)?.push(id);
  }

  const matches = [];
  for (const { id, humanText, weights, countLabels, min, max } of stats) {
    if (countLabels) {
      const filters = countLabels.flatMap(text => byText.get(text).map(id => ({ id, value: {} })));
      if (filters.length < min) return { error: "Not enough matching trade stats to limit affixes." };
      matches.push({ type: "count", filters, value: { min, max } });
      continue;
    }
    if (id) {
      if (pseudoIds.has(id)) matches.push({ type: "and", filter: { id, value: { min, max } } });
      continue;
    }
    if (weights) {
      const filters = [];
      for (const [text, weight] of Object.entries(weights)) {
        for (const id of byText.get(text)) filters.push({ id, value: { weight } });
      }
      if (filters.length) matches.push({ type: "weight", filters, value: { min, max } });
      continue;
    }

    let ids = byText.get(humanText);
    let value = { min, max };
    if (!ids.length && min != null && humanText.includes("% reduced ")) {
      // Trade expresses reductions as negative increases: at least 35% reduced means max -35.
      ids = byText.get(humanText.replace("% reduced ", "% increased "));
      value = { min: max == null ? undefined : -max, max: -min };
    }
    if (ids.length === 1) {
      matches.push({ type: "and", filter: { id: ids[0], value } });
    } else if (ids.length > 1) {
      const filters = ids.map(id => ({ id, value: { ...value } }));
      matches.push({ type: "count", filters, value: { min: 1 } });
    }
  }
  if (!matches.length) return { error: "No matching stats found on PoE 2 Trade." };

  if (clear) store.commit("clearSearchForm");
  if (category) {
    store.commit("setPropertyFilter", {
      group: "type_filters", index: "category", value: { option: category.id },
    });
  }
  for (const { type, filter, filters, value } of matches) {
    if (type === "and") {
      store.commit("setStatFilter", { group: 0, value: filter });
    } else {
      const group = store.state.persistent.stats.length;
      store.commit("pushStatGroup", { type, filters });
      store.commit("setStatGroupValue", { group, value });
    }
  }
  store.commit("setSearchDirty");
  store.commit("showAdvancedSearch", true);
  return { applied: matches.length, categoryMissing: Boolean(itemClass && !category) };
}
