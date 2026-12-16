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
  chrome.storage.local.get(["minBuffer", "maxBuffer", "genericAttributes", "genericElementalResists", "genericElementalAttacks", "clearCheckbox"], (result) => {
    minBufferInput.value = result.minBuffer || 0;
    document.getElementById('minBufferRange').value = result.minBuffer || 0
    maxBufferInput.value = result.maxBuffer || 0;
    document.getElementById('maxBufferRange').value = result.maxBuffer || 0
    genericAttributesCheckbox.checked = result.genericAttributes || false;
    genericElementalResistsCheckbox.checked = result.genericElementalResists || false;
    genericElementalAttacksCheckbox.checked = result.genericElementalAttacks || false;
    clearCheckbox.checked = result.clearCheckbox || false;
  });

  // Save form field changes to local storage
  const saveToLocalStorage = () => {
    chrome.storage.local.set({
      minBuffer: minBufferInput.value,
      maxBuffer: maxBufferInput.value,
      genericAttributes: genericAttributesCheckbox.checked,
      genericElementalResists: genericElementalResistsCheckbox.checked,
      genericElementalAttacks: genericElementalAttacksCheckbox.checked,
      clearCheckbox: clearCheckbox.checked
    });
  };

  minBufferInput.addEventListener("input", saveToLocalStorage);
  document.getElementById('minBufferRange').addEventListener("input", saveToLocalStorage)
  maxBufferInput.addEventListener("input", saveToLocalStorage);
  document.getElementById('maxBufferRange').addEventListener("input", saveToLocalStorage)
  genericAttributesCheckbox.addEventListener("change", saveToLocalStorage);
  genericElementalResistsCheckbox.addEventListener("change", saveToLocalStorage);
  genericElementalAttacksCheckbox.addEventListener("change", saveToLocalStorage);
  clearCheckbox.addEventListener("change", saveToLocalStorage);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const showError = (message) => {
      status.textContent = message;
      status.style.color = "red";
    };

    const text = itemText.value.trim();
    if (!text) return showError("Please paste the item text.");

    const { itemClass, stats } = parseItem(text, {
      attributes: genericAttributesCheckbox.checked,
      resists: genericElementalResistsCheckbox.checked,
      attacks: genericElementalAttacksCheckbox.checked,
      minBuffer: minBufferInput.valueAsNumber || 0,
      maxBuffer: maxBufferInput.valueAsNumber || 0,
    });
    if (!stats.length) return showError("Paste advanced item text with Prefix Modifier or Suffix Modifier headers.");

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!/^https:\/\/(?:[\w-]+\.)*pathofexile\.com\/trade2(?:\/|$)/.test(tab?.url)) {
        return showError("Open the PoE 2 trade search first.");
      }

      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: applyTradeFilters,
        args: [{ itemClass, stats, clear: clearCheckbox.checked }],
      });
      const result = injection?.result;
      if (!result) return showError("Could not update the trade form. Reload the page and try again.");
      if (result.error) return showError(result.error);

      const { applied, categoryMissing } = result;
      status.textContent = `Applied ${applied} of ${stats.length} stats.`;
      if (categoryMissing) status.textContent += ` Unknown item class: ${itemClass}.`;
      status.style.color = applied === stats.length && !categoryMissing ? "green" : "darkorange";
    } catch (error) {
      showError(`Failed to set filters: ${error.message}`);
    }
  });
});

const pseudoGroups = {
  attributes: {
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
  },
  resists: {
    id: "pseudo.pseudo_total_elemental_resistance",
    multipliers: {
      "#% to Fire Resistance": 1,
      "#% to Cold Resistance": 1,
      "#% to Lightning Resistance": 1,
      "#% to Fire and Cold Resistances": 2,
      "#% to Fire and Lightning Resistances": 2,
      "#% to Cold and Lightning Resistances": 2,
      "#% to all Elemental Resistances": 3,
    },
  },
};

const addedDamageLabels = new Map();
for (const label of [...Object.keys(attackWeights), ...Object.keys(weaponWeightGroups[0].weights)]) {
  addedDamageLabels.set(label.toLowerCase(), label);
}

function parseItem(text, { attributes, resists, attacks, minBuffer, maxBuffer }) {
  const lines = text.split("\n").map(line => line.trim());
  const itemClass = lines[0].match(/^Item Class:\s*(.+)$/)?.[1];
  const localWeights = weaponWeightGroups.find(group => group.classes.includes(itemClass))?.weights;
  const stats = [];
  const sums = new Map();
  let inAffix = false;

  for (const line of lines) {
    if (line === "--------" || line.startsWith("{")) {
      inAffix = /^\{\s+(?:[\w-]+\s+)*(?:Prefix|Suffix)\s+Modifier\b/.test(line);
      continue;
    }
    if (!inAffix || !line) continue;

    const cleaned = line.replace(/\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/g, "");
    const humanText = cleaned.replace(/[+-]?\d+(?:\.\d+)?/g, "#");
    const range = cleaned.match(/(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)/);
    const label = attacks && range && addedDamageLabels.get(humanText.toLowerCase());
    const weights = label && (Object.hasOwn(attackWeights, label) ? attackWeights : localWeights);
    if (weights) {
      const average = (Number(range[1]) + Number(range[2])) / 2;
      sums.set(weights, (sums.get(weights) ?? 0) + average * weights[label]);
      continue;
    }

    const number = cleaned.match(/[+-]?\d+(?:\.\d+)?/);
    const value = range ? Math.floor((Number(range[1]) + Number(range[2])) / 2)
      : number ? Number(number[0]) : null;
    if (attributes && value !== null && Object.hasOwn(pseudoGroups.attributes.multipliers, humanText)) {
      const { id, multipliers } = pseudoGroups.attributes;
      sums.set(id, (sums.get(id) ?? 0) + value * multipliers[humanText]);
    } else if (resists && value !== null && Object.hasOwn(pseudoGroups.resists.multipliers, humanText)) {
      const { id, multipliers } = pseudoGroups.resists;
      sums.set(id, (sums.get(id) ?? 0) + value * multipliers[humanText]);
    } else {
      stats.push({ humanText, value });
    }
  }

  for (const [key, value] of sums) {
    stats.push(typeof key === "string" ? { id: key, value } : { weights: key, value });
  }
  const filters = stats.map(({ value, ...stat }) => {
    if (value === null) return stat;
    const isLocal = localWeights && stat.weights === localWeights;
    const adjust = percent => {
      const adjusted = value * (1 + percent / 100);
      // Half-point weapon rolls times hundredth weights can need three places.
      if (isLocal) return Number(adjusted.toFixed(3));
      return stat.weights !== attackWeights && Number.isInteger(value) ? Math.round(adjusted) : Number(adjusted.toFixed(2));
    };
    stat.min = adjust(-minBuffer);
    if (maxBuffer > 0) stat.max = adjust(maxBuffer);
    return stat;
  });

  return { itemClass, stats: filters };
}
