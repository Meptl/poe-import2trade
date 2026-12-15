// Executed in the page's MAIN world by chrome.scripting; keep dependencies local.
function applyTradeFilters({ itemClass, stats, clear }) {
  const provides = document.querySelector("#trade")?.__vue_app__?._context.provides;
  const store = provides?.store;
  const data = provides?.static_;
  const entries = data?.knownStats?.find(group => group.id === "explicit")?.entries;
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
  for (const { humanText, alternatives } of stats) {
    for (const text of alternatives ?? [humanText]) {
      byText.set(text, []);
      if (text.includes("% reduced ")) byText.set(text.replace("% reduced ", "% increased "), []);
    }
  }
  for (const { id, text } of entries) {
    const label = text.replace(/ \((Local|Global|Jewel)\)$/, "");
    byText.get(label)?.push(id);
  }

  const matches = [];
  for (const { humanText, alternatives, min, max } of stats) {
    if (alternatives) {
      const ids = alternatives.flatMap(text => byText.get(text) ?? []);
      if (ids.length) matches.push({ ids, type: "weight", value: { min, max } });
      continue;
    }

    let ids = byText.get(humanText);
    let value = { min, max };
    if (!ids.length && min != null && humanText.includes("% reduced ")) {
      // Trade expresses reductions as negative increases: at least 35% reduced means max -35.
      ids = byText.get(humanText.replace("% reduced ", "% increased "));
      value = { min: max == null ? undefined : -max, max: -min };
    }
    if (ids.length) matches.push({ ids, type: ids.length > 1 ? "count" : "and", value });
  }
  if (!matches.length) return { error: "No matching explicit stats found on PoE 2 Trade." };

  if (clear) store.commit("clearSearchForm");
  if (category) {
    store.commit("setPropertyFilter", {
      group: "type_filters", index: "category", value: { option: category.id },
    });
  }
  for (const { ids, type, value } of matches) {
    if (type === "and") {
      store.commit("setStatFilter", { group: 0, value: { id: ids[0], value } });
    } else {
      const group = store.state.persistent.stats.length;
      const filters = ids.map(id => ({ id, value: type === "count" ? { ...value } : { weight: 1 } }));
      store.commit("pushStatGroup", { type, filters });
      store.commit("setStatGroupValue", { group, value: type === "count" ? { min: 1 } : value });
    }
  }
  store.commit("setSearchDirty");
  store.commit("showAdvancedSearch", true);
  return { applied: matches.length, categoryMissing: Boolean(itemClass && !category) };
}
