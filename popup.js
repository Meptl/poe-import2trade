document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("statForm");
  const itemText = document.getElementById("itemText");
  const minBufferInput = document.getElementById("minBufferInput");
  const maxBufferInput = document.getElementById("maxBufferInput");
  const status = document.getElementById("status");
  const clearCheckbox = document.getElementById("clearCheckbox");
  const genericAttributesCheckbox = document.getElementById("genericAttributes");
  const genericElementalResistsCheckbox = document.getElementById("genericElementalResists");
  const genericElementalAttacksCheckbox = document.getElementById("genericElementalAttacks");
  const searchDpsArmourCheckbox = document.getElementById("searchDpsArmour");
  const checkboxes = [...form.querySelectorAll('input[type="checkbox"]')];
  const syncOptions = () => {
    const resistDisabled = !genericElementalResistsCheckbox.checked;
    form.elements.limitAttributes.disabled = !genericAttributesCheckbox.checked;
    form.elements.limitResists.disabled = resistDisabled;
    form.elements.implicitResists.disabled = resistDisabled;
    form.elements.limitAttacks.disabled = !genericElementalAttacksCheckbox.checked;
    form.elements.assumeIron.disabled = !searchDpsArmourCheckbox.checked;
  };

  // ui test
  const syncSliderWithInput = (rangeEl, numberEl) => {
    // Range to number
    rangeEl.addEventListener('input', () => {
      numberEl.value = rangeEl.value;
    });

    // Number to range
    numberEl.addEventListener('input', () => {
      rangeEl.value = numberEl.value;
    });
  };

  syncSliderWithInput(
    document.getElementById('minBufferRange'),
    document.getElementById('minBufferInput')
  );

  syncSliderWithInput(
    document.getElementById('maxBufferRange'),
    document.getElementById('maxBufferInput')
  );

  // end ui test

  // Load saved values from storage
  chrome.storage.local.get(["minBuffer", "maxBuffer", ...checkboxes.map(input => input.id)], (result) => {
    minBufferInput.value = result.minBuffer || 0;
    document.getElementById('minBufferRange').value = result.minBuffer || 0
    maxBufferInput.value = result.maxBuffer || 0;
    document.getElementById('maxBufferRange').value = result.maxBuffer || 0
    for (const input of checkboxes) input.checked = result[input.id] ?? false;
    syncOptions();
  });

  // Save form field changes to local storage
  const saveToLocalStorage = () => {
    chrome.storage.local.set({
      minBuffer: minBufferInput.value,
      maxBuffer: maxBufferInput.value,
      ...Object.fromEntries(checkboxes.map(input => [input.id, input.checked])),
    });
  };

  minBufferInput.addEventListener("input", saveToLocalStorage);
  document.getElementById('minBufferRange').addEventListener("input", saveToLocalStorage)
  maxBufferInput.addEventListener("input", saveToLocalStorage);
  document.getElementById('maxBufferRange').addEventListener("input", saveToLocalStorage)
  for (const input of checkboxes) {
    input.addEventListener("change", () => {
      syncOptions();
      saveToLocalStorage();
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const showError = (message) => {
      status.textContent = message;
      status.style.color = "red";
    };

    const text = itemText.value.trim();
    if (!text) return showError("Please paste the item text.");

    const { itemClass, itemType, stats, equipment } = parseItem(text, {
      attributes: genericAttributesCheckbox.checked,
      resists: genericElementalResistsCheckbox.checked,
      attacks: genericElementalAttacksCheckbox.checked,
      implicitResists: form.elements.implicitResists.checked,
      limitAttributes: form.elements.limitAttributes.checked,
      limitResists: form.elements.limitResists.checked,
      limitAttacks: form.elements.limitAttacks.checked,
      searchDpsArmour: searchDpsArmourCheckbox.checked,
      assumeIron: form.elements.assumeIron.checked,
      minBuffer: minBufferInput.valueAsNumber || 0,
      maxBuffer: maxBufferInput.valueAsNumber || 0,
    });
    if (!stats.length && !equipment.length) return showError("Paste advanced item text with Prefix, Suffix, or Unique Modifier headers.");

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!/^https:\/\/(?:[\w-]+\.)*pathofexile\.com\/trade2(?:\/|$)/.test(tab?.url)) {
        return showError("Open the PoE 2 trade search first.");
      }

      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: applyTradeFilters,
        args: [{ itemClass, itemType, stats, equipment, clear: clearCheckbox.checked }],
      });
      const result = injection?.result;
      if (!result) return showError("Could not update the trade form. Reload the page and try again.");
      if (result.error) return showError(result.error);

      const { applied, equipmentApplied = [], categoryMissing } = result;
      const appliedEquipmentSet = new Set(equipmentApplied);
      const parts = [];
      if (stats.length) parts.push(`${applied} of ${stats.length} stats`);
      for (const item of equipment) {
        if (appliedEquipmentSet.has(item.id)) {
          const range = item.min != null
            ? `${item.min}${item.max != null ? `-${item.max}` : "+"}`
            : item.max != null ? `<=${item.max}` : "any";
          parts.push(`${item.label} (${range})`);
        }
      }
      status.textContent = `Applied ${parts.join(", ")}.`;
      if (categoryMissing) status.textContent += ` Unknown item class: ${itemClass}.`;
      const allApplied = applied === stats.length && equipmentApplied.length === equipment.length && !categoryMissing;
      status.style.color = allApplied ? "green" : "darkorange";
    } catch (error) {
      showError(`Failed to set filters: ${error.message}`);
    }
  });
});

// Always use the pseudo stat for attributes (includes implicits); weighted sum groups
// for attributes are broken on the trade site.
const attributePseudo = {
  id: "pseudo.pseudo_total_attributes",
  multipliers: {
    "# to Strength": 1,
    "# to Dexterity": 1,
    "# to Intelligence": 1,
    "# to Strength and Dexterity": 2,
    "# to Strength and Intelligence": 2,
    "# to Dexterity and Intelligence": 2,
    "# to all Attributes": 3,
  },
};
const resistanceWeights = {
  "#% to Fire Resistance": 1,
  "#% to Cold Resistance": 1,
  "#% to Lightning Resistance": 1,
  "#% to Fire and Cold Resistances": 2,
  "#% to Fire and Lightning Resistances": 2,
  "#% to Cold and Lightning Resistances": 2,
  "#% to Fire and Chaos Resistances": 1,
  "#% to Cold and Chaos Resistances": 1,
  "#% to Lightning and Chaos Resistances": 1,
  "#% to all Elemental Resistances": 3,
};
const resistancePseudo = {
  id: "pseudo.pseudo_total_elemental_resistance",
  multipliers: resistanceWeights,
};
const chaosResistanceWeights = {
  "#% to Chaos Resistance": 1,
  "#% to Fire and Chaos Resistances": 1,
  "#% to Cold and Chaos Resistances": 1,
  "#% to Lightning and Chaos Resistances": 1,
};
const chaosResistancePseudo = {
  id: "pseudo.pseudo_total_chaos_resistance",
  multipliers: chaosResistanceWeights,
};
const resistanceCountLabels = [...new Set([
  ...Object.keys(resistanceWeights),
  ...Object.keys(chaosResistanceWeights),
])];
const tabletUsesPseudoId = "pseudo.pseudo_number_of_uses_remaining";

const addedDamageLabels = new Map();
for (const label of [...Object.keys(attackWeights), ...Object.keys(weaponWeightGroups[0].weights)]) {
  addedDamageLabels.set(label.toLowerCase(), label);
}

const IRON_RUNE_PHYS_PCT = 18;
const twoHandedWeaponClasses = new Set([
  "Two Hand Swords",
  "Two Hand Axes",
  "Two Hand Maces",
  "Bows",
  "Crossbows",
  "Quarterstaves",
  "Talismans",
  "Staves",
]);
const oneHandedWeaponClasses = new Set([
  "One Hand Swords",
  "One Hand Axes",
  "One Hand Maces",
  "Claws",
  "Daggers",
  "Spears",
  "Flails",
  "Traps",
]);

function defaultWeaponSockets(itemClass) {
  if (twoHandedWeaponClasses.has(itemClass)) return 2;
  if (oneHandedWeaponClasses.has(itemClass)) return 1;
  return 0;
}

function parseWeaponDps(lines, { itemClass, assumeIron = false } = {}) {
  let section = 0;
  let quality = 0;
  let sockets = 0;
  let corrupted = false;
  let physAvg = 0;
  let otherAvg = 0;
  let aps = 0;
  let localPhysPct = 0;
  let localApsPct = 0;
  let localFlatPhysAvg = 0;
  let localFlatOtherAvg = 0;
  let runePhysPct = 0;
  let runeApsPct = 0;
  let runeFlatPhysAvg = 0;
  let runeFlatOtherAvg = 0;

  for (const line of lines) {
    if (line === "--------") {
      section++;
      continue;
    }
    if (section === 1) {
      let match;
      if ((match = line.match(/^Quality:\s*\+?(\d+)%/))) {
        quality = Number(match[1]);
      } else if ((match = line.match(/^Attacks per Second:\s*(\d+(?:\.\d+)?)/))) {
        aps = Number(match[1]);
      } else if ((match = line.match(/^Physical Damage:\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/))) {
        physAvg += (Number(match[1]) + Number(match[2])) / 2;
      } else if (/^(?:Fire|Cold|Lightning|Elemental|Chaos) Damage:/.test(line)) {
        for (const [, min, max] of line.matchAll(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/g)) {
          otherAvg += (Number(min) + Number(max)) / 2;
        }
      }
      continue;
    }
    if (section > 1 && line && !line.startsWith("{")) {
      if (line === "Corrupted") {
        corrupted = true;
        continue;
      }
      let match;
      if ((match = line.match(/^Sockets:\s*(.+)$/))) {
        sockets = (match[1].match(/[A-Z]/g) ?? []).length;
        continue;
      }
      const isRune = line.endsWith("(rune)");
      const cleaned = line
        .replace(/\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/g, "")
        .replace(/\s+(?:\((?:rune|enchant|implicit|fractured|crafted|desecrated)\)|—\s+Unscalable Value)$/g, "");
      if ((match = cleaned.match(/^([+-]?\d+(?:\.\d+)?)% (increased|reduced) Physical Damage$/))) {
        const value = (match[2] === "reduced" ? -1 : 1) * Number(match[1]);
        localPhysPct += value;
        if (isRune) runePhysPct += value;
      } else if ((match = cleaned.match(/^([+-]?\d+(?:\.\d+)?)% (increased|reduced) Attack Speed$/))) {
        const value = (match[2] === "reduced" ? -1 : 1) * Number(match[1]);
        localApsPct += value;
        if (isRune) runeApsPct += value;
      } else if ((match = cleaned.match(/^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Physical [Dd]amage$/))) {
        const avg = (Number(match[1]) + Number(match[2])) / 2;
        localFlatPhysAvg += avg;
        if (isRune) runeFlatPhysAvg += avg;
      } else if ((match = cleaned.match(/^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) (?:Fire|Cold|Lightning|Chaos) [Dd]amage$/))) {
        const avg = (Number(match[1]) + Number(match[2])) / 2;
        localFlatOtherAvg += avg;
        if (isRune) runeFlatOtherAvg += avg;
      }
    }
  }

  if (!aps || (!physAvg && !otherAvg)) return null;
  // Normalize physical damage to at least 20% quality (weapons scale phys multiplicatively by quality).
  const qualMult = 1 + quality / 100;
  const targetQualMult = 1 + Math.max(20, quality) / 100;
  const physMult = 1 + localPhysPct / 100;
  const apsMult = 1 + localApsPct / 100;

  // Back-calculate unmodified 20%-quality base weapon DPS from local modifiers.
  const unscaledPhysAvg = physMult > 0 ? physAvg / qualMult / physMult : 0;
  const basePhysAvg = Math.max(0, unscaledPhysAvg - localFlatPhysAvg);
  const baseOtherAvg = Math.max(0, otherAvg - localFlatOtherAvg);
  const baseAps = apsMult > 0 ? aps / apsMult : aps;
  const baseDps = (basePhysAvg * 1.2 + baseOtherAvg) * baseAps;

  let totalDps;
  if (assumeIron) {
    // Replace existing rune DPS modifiers with an Iron Rune (+18% phys) per socket.
    const targetSockets = corrupted ? sockets : Math.max(defaultWeaponSockets(itemClass), sockets);
    const targetPhysMult = Math.max(0, 1 + (localPhysPct - runePhysPct + targetSockets * IRON_RUNE_PHYS_PCT) / 100);
    const targetPhysAvg = Math.max(0, unscaledPhysAvg - runeFlatPhysAvg) * targetPhysMult * targetQualMult;
    const targetOtherAvg = Math.max(0, otherAvg - runeFlatOtherAvg);
    const targetAps = runeApsPct && apsMult > 0
      ? baseAps * Math.max(0, 1 + (localApsPct - runeApsPct) / 100)
      : aps;
    totalDps = (targetPhysAvg + targetOtherAvg) * targetAps;
  } else {
    totalDps = (physAvg * targetQualMult / qualMult + otherAvg) * aps;
  }

  return { totalDps, baseDps };
}

const defenseFilters = [
  { id: "ar", label: "Armour" },
  { id: "ev", label: "Evasion" },
  { id: "es", label: "Energy Shield" },
];

function parseArmourDefenses(lines) {
  let section = 0;
  let quality = 0;
  const current = { ar: 0, ev: 0, es: 0 };
  const localPct = { ar: 0, ev: 0, es: 0 };
  const localFlat = { ar: 0, ev: 0, es: 0 };

  for (const line of lines) {
    if (line === "--------") {
      section++;
      continue;
    }
    if (section === 1) {
      let match;
      if ((match = line.match(/^Quality:\s*\+?(\d+)%/))) {
        quality = Number(match[1]);
      } else if ((match = line.match(/^Armour:\s*(\d+)/))) {
        current.ar = Number(match[1]);
      } else if ((match = line.match(/^Evasion Rating:\s*(\d+)/))) {
        current.ev = Number(match[1]);
      } else if ((match = line.match(/^Energy Shield:\s*(\d+)/))) {
        current.es = Number(match[1]);
      }
      continue;
    }
    if (section > 1 && line && !line.startsWith("{")) {
      const cleaned = line
        .replace(/\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/g, "")
        .replace(/\s+(?:\((?:rune|enchant|implicit|fractured|crafted|desecrated)\)|—\s+Unscalable Value)$/g, "");
      let match;
      if ((match = cleaned.match(/^([+-]?\d+(?:\.\d+)?)% (increased|reduced) (Armour|Evasion(?: Rating)?|Energy Shield|Armour and Evasion(?: Rating)?|Armour and Energy Shield|Evasion(?: Rating)? and Energy Shield|Armour, Evasion(?: Rating)? and Energy Shield)$/))) {
        const pct = (match[2] === "reduced" ? -1 : 1) * Number(match[1]);
        const target = match[3];
        if (target.includes("Armour")) localPct.ar += pct;
        if (target.includes("Evasion")) localPct.ev += pct;
        if (target.includes("Energy Shield")) localPct.es += pct;
      } else if ((match = cleaned.match(/^([+-]?\d+(?:\.\d+)?) to Armour$/))) {
        localFlat.ar += Number(match[1]);
      } else if ((match = cleaned.match(/^([+-]?\d+(?:\.\d+)?) to Evasion Rating$/))) {
        localFlat.ev += Number(match[1]);
      } else if ((match = cleaned.match(/^([+-]?\d+(?:\.\d+)?) to maximum Energy Shield$/))) {
        localFlat.es += Number(match[1]);
      }
    }
  }

  const results = [];
  const qualMult = 1 + quality / 100;
  for (const { id, label } of defenseFilters) {
    if (!current[id]) continue;
    // Normalize defences to at least 20% quality (armour scales multiplicatively by quality).
    const total = quality >= 20 ? current[id] : current[id] * 1.2 / qualMult;
    const mult = 1 + localPct[id] / 100;
    const baseRaw = mult > 0 ? Math.max(0, current[id] / qualMult / mult - localFlat[id]) : 0;
    const base = baseRaw * 1.2;
    results.push({ id, label, total, base });
  }
  return results;
}

function rangeAboveBase(total, base, minBuffer, maxBuffer, decimals) {
  // Apply variance only to values gained above the item's unmodified 20%-quality base.
  const floorBase = total >= base ? base : 0;
  const delta = total - floorBase;
  const filter = {};
  if (minBuffer < 100) {
    const rawMin = Math.max(0, floorBase + delta * (1 - minBuffer / 100));
    filter.min = decimals ? Number(rawMin.toFixed(decimals)) : Math.floor(rawMin + 1e-9);
  }
  if (maxBuffer > 0) {
    const rawMax = floorBase + delta * (1 + maxBuffer / 100);
    filter.max = decimals ? Number(rawMax.toFixed(decimals)) : Math.ceil(rawMax - 1e-9);
  }
  return filter;
}

const dpsAffixPattern = /^(?:#% (?:increased|reduced) (?:Physical Damage|Attack Speed)|Adds # to # (?:Physical|Fire|Cold|Lightning|Chaos) [Dd]amage)$/;
const armourPctPattern = /^#% (?:increased|reduced) (Armour|Evasion(?: Rating)?|Energy Shield|Armour and Evasion(?: Rating)?|Armour and Energy Shield|Evasion(?: Rating)? and Energy Shield|Armour, Evasion(?: Rating)? and Energy Shield)$/;
const armourFlatIds = {
  "# to Armour": "ar",
  "# to Evasion Rating": "ev",
  "# to maximum Energy Shield": "es",
};

function isArmourAffix(humanText, armourIds) {
  if (!armourIds.size) return false;
  if (Object.hasOwn(armourFlatIds, humanText)) return armourIds.has(armourFlatIds[humanText]);
  const match = humanText.match(armourPctPattern);
  if (!match) return false;
  const target = match[1];
  return (target.includes("Armour") && armourIds.has("ar"))
    || (target.includes("Evasion") && armourIds.has("ev"))
    || (target.includes("Energy Shield") && armourIds.has("es"));
}

function parseItem(text, { attributes, resists, attacks, implicitResists, limitAttributes, limitResists, limitAttacks, searchDpsArmour, assumeIron, minBuffer, maxBuffer }) {
  const lines = text.split("\n").map(line => line.trim());
  const headerEnd = lines.indexOf("--------");
  const header = (headerEnd === -1 ? lines : lines.slice(0, headerEnd)).filter(Boolean);
  const itemClass = header[0]?.match(/^Item Class:\s*(.+)$/)?.[1];
  const rarity = header[1]?.match(/^Rarity:\s*(.+)$/)?.[1];
  const itemType = itemClass === "Tablet" && rarity && rarity !== "Unique" && header.length >= 3
    ? header.at(-1)
    : undefined;
  const localWeights = weaponWeightGroups.find(group => group.classes.includes(itemClass))?.weights;
  const elementalResistGroup = implicitResists ? resistancePseudo : resistanceWeights;
  const chaosResistGroup = implicitResists ? chaosResistancePseudo : chaosResistanceWeights;
  const stats = [];
  const sums = new Map();
  let inAffix = false;
  let inImplicit = false;
  let affix = 0;
  let resistAffixCount = 0;
  let lastResistAffix = 0;

  function addToGroup(group, value, limit) {
    let sum = sums.get(group);
    if (!sum) {
      sum = { value: 0, count: 0 };
      sums.set(group, sum);
    }
    sum.value += value;
    // Multiple lines under one modifier header belong to one affix.
    if (limit && sum.lastAffix !== affix) {
      sum.count++;
      sum.lastAffix = affix;
    }
  }

  for (const line of lines) {
    if (line === "--------" || line.startsWith("{")) {
      inAffix = /^\{\s+(?:[\w-]+\s+)*(?:Prefix|Suffix|Unique)\s+Modifier\b/.test(line);
      inImplicit = /^\{\s+(?:[\w-]+\s+)*Implicit\s+Modifier\b/.test(line);
      if (inAffix) affix++;
      continue;
    }
    if ((!inAffix && !inImplicit) || !line || line.endsWith("(rune)")) continue;

    const cleaned = line
      .replace(/\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/g, "")
      .replace(/\s+—\s+Unscalable Value$/, "");
    const humanText = cleaned.replace(/[+-]?\d+(?:\.\d+)?/g, "#");
    const range = cleaned.match(/(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)/);
    const label = inAffix && attacks && range && addedDamageLabels.get(humanText.toLowerCase());
    const weights = label && (Object.hasOwn(attackWeights, label) ? attackWeights : localWeights);
    if (weights) {
      const average = (Number(range[1]) + Number(range[2])) / 2;
      addToGroup(weights, average * weights[label], limitAttacks);
      continue;
    }

    const number = cleaned.match(/[+-]?\d+(?:\.\d+)?/);
    const value = range ? Math.floor((Number(range[1]) + Number(range[2])) / 2)
      : number ? Number(number[0]) : null;
    if (attributes && value !== null && Object.hasOwn(attributePseudo.multipliers, humanText)) {
      addToGroup(attributePseudo, value * attributePseudo.multipliers[humanText], inAffix && limitAttributes);
    } else if (
      (inAffix || implicitResists) && resists && value !== null
      && (Object.hasOwn(resistanceWeights, humanText) || Object.hasOwn(chaosResistanceWeights, humanText))
    ) {
      if (Object.hasOwn(resistanceWeights, humanText)) {
        addToGroup(elementalResistGroup, value * resistanceWeights[humanText], false);
      }
      if (Object.hasOwn(chaosResistanceWeights, humanText)) {
        addToGroup(chaosResistGroup, value * chaosResistanceWeights[humanText], false);
      }
      if (inAffix && limitResists && lastResistAffix !== affix) {
        resistAffixCount++;
        lastResistAffix = affix;
      }
    } else if (inImplicit && itemClass === "Tablet" && value !== null && /^# uses? remaining$/.test(humanText)) {
      stats.push({ id: tabletUsesPseudoId, value });
    } else if (inAffix) {
      const existing = stats.find(stat => stat.humanText === humanText);
      if (existing) {
        if (value !== null) existing.value += value;
      } else {
        stats.push({ humanText, value });
      }
    }
  }

  const equipment = [];
  let hasDps = false;
  const armourIds = new Set();
  if (searchDpsArmour) {
    const weaponDps = parseWeaponDps(lines, { itemClass, assumeIron });
    if (weaponDps !== null) {
      hasDps = true;
      equipment.push({
        id: "dps",
        label: "DPS",
        ...rangeAboveBase(weaponDps.totalDps, weaponDps.baseDps, minBuffer, maxBuffer, 2),
      });
    }
    const defenses = parseArmourDefenses(lines);
    // Keep one defense filter (preferring the largest value, e.g. Armour/Evasion over ES,
    // for finer granularity) and set the remaining defenses to min 1 to lock in hybrid bases.
    const primaryDefense = defenses.reduce((best, defense) => (
      !best || defense.total > best.total ? defense : best
    ), null);
    for (const defense of defenses) {
      const { id, label, total, base } = defense;
      armourIds.add(id);
      equipment.push(defense === primaryDefense
        ? { id, label, ...rangeAboveBase(total, base, minBuffer, maxBuffer, 0) }
        : { id, label, min: 1 });
    }
  }

  for (const [group, { value, count }] of sums) {
    const disabled = Boolean(hasDps && localWeights && group === localWeights);
    const stat = group.id ? { id: group.id, value } : { weights: group, value };
    stats.push(disabled ? { ...stat, disabled: true } : stat);
    if (count) {
      const countStat = { countLabels: Object.keys(group.multipliers ?? group), min: count, max: count, value: null };
      stats.push(disabled ? { ...countStat, disabled: true } : countStat);
    }
  }
  if (resistAffixCount) {
    stats.push({ countLabels: resistanceCountLabels, min: resistAffixCount, max: resistAffixCount, value: null });
  }
  const filters = stats.map(({ value, ...stat }) => {
    if (stat.humanText && ((hasDps && dpsAffixPattern.test(stat.humanText)) || isArmourAffix(stat.humanText, armourIds))) {
      stat.disabled = true;
    }
    if (value === null) return stat;
    const isLocal = localWeights && stat.weights === localWeights;
    const adjust = percent => {
      const adjusted = value * (1 + percent / 100);
      // Half-point weapon rolls times hundredth weights can need three places.
      if (isLocal) return Number(adjusted.toFixed(3));
      return stat.weights !== attackWeights && Number.isInteger(value) ? Math.round(adjusted) : Number(adjusted.toFixed(2));
    };
    if (minBuffer < 100) stat.min = adjust(-minBuffer);
    if (maxBuffer > 0) stat.max = adjust(maxBuffer);
    return stat;
  });

  return { itemClass, itemType, stats: filters, equipment };
}
