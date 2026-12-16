document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("statForm");
  const itemText = document.getElementById("itemText");
  const minBufferInput = document.getElementById("minBufferInput");
  const maxBufferInput = document.getElementById("maxBufferInput");
  const status = document.getElementById("status");
  const clearCheckbox = document.getElementById("clearCheckbox");
  const genericAttributesCheckbox = document.getElementById("genericAttributes");
  const genericElementalResistsCheckbox = document.getElementById("genericElementalResists");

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
  chrome.storage.local.get(["minBuffer", "maxBuffer", "genericAttributes", "genericElementalResists", "clearCheckbox"], (result) => {
    minBufferInput.value = result.minBuffer || 0;
    document.getElementById('minBufferRange').value = result.minBuffer || 0
    maxBufferInput.value = result.maxBuffer || 0;
    document.getElementById('maxBufferRange').value = result.maxBuffer || 0
    genericAttributesCheckbox.checked = result.genericAttributes || false;
    genericElementalResistsCheckbox.checked = result.genericElementalResists || false;
    clearCheckbox.checked = result.clearCheckbox || false;
  });

  // Save form field changes to local storage
  const saveToLocalStorage = () => {
    chrome.storage.local.set({
      minBuffer: minBufferInput.value,
      maxBuffer: maxBufferInput.value,
      genericAttributes: genericAttributesCheckbox.checked,
      genericElementalResists: genericElementalResistsCheckbox.checked,
      clearCheckbox: clearCheckbox.checked
    });
  };

  minBufferInput.addEventListener("input", saveToLocalStorage);
  document.getElementById('minBufferRange').addEventListener("input", saveToLocalStorage)
  maxBufferInput.addEventListener("input", saveToLocalStorage);
  document.getElementById('maxBufferRange').addEventListener("input", saveToLocalStorage)
  genericAttributesCheckbox.addEventListener("change", saveToLocalStorage);
  genericElementalResistsCheckbox.addEventListener("change", saveToLocalStorage);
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

function parseItem(text, { attributes, resists, minBuffer, maxBuffer }) {
  const lines = text.split("\n").map(line => line.trim());
  const itemClass = lines[0].match(/^Item Class:\s*(.+)$/)?.[1];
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

    const range = cleaned.match(/(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)/);
    const number = cleaned.match(/[+-]?\d+(?:\.\d+)?/);
    const value = range ? Math.floor((Number(range[1]) + Number(range[2])) / 2)
      : number ? Number(number[0]) : null;
    const humanText = cleaned.replace(/[+-]?\d+(?:\.\d+)?/g, "#");

    let alternatives;
    if (attributes && /^# to (Strength|Dexterity|Intelligence)$/.test(humanText)) {
      alternatives = ["Strength", "Dexterity", "Intelligence"].map(name => `# to ${name}`);
    } else if (resists && /^#% to (Fire|Cold|Lightning) Resistance$/.test(humanText)) {
      alternatives = ["Fire", "Cold", "Lightning"].map(name => `#% to ${name} Resistance`);
    }
    if (alternatives) {
      const key = alternatives[0];
      if (!sums.has(key)) sums.set(key, { alternatives, value: 0 });
      sums.get(key).value += value;
    } else {
      stats.push({ humanText, value });
    }
  }

  stats.push(...sums.values());
  const filters = stats.map(({ value, ...stat }) => {
    if (value === null) return stat;
    const adjust = percent => {
      const adjusted = value * (1 + percent / 100);
      return Number.isInteger(value) ? Math.round(adjusted) : Number(adjusted.toFixed(2));
    };
    stat.min = adjust(-minBuffer);
    if (maxBuffer > 0) stat.max = adjust(maxBuffer);
    return stat;
  });
  return { itemClass, stats: filters };
}
