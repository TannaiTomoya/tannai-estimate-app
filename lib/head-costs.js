// Only these public sample parameters can be persisted. A null override follows
// the corresponding HTML default, whereas a zero amount is an explicit price.
export const costFields = {
  price:   { label: "鋼材単価",        unit: "円/kg", min: 1,   max: 10000,    step: 1 },
  markup:  { label: "材料の掛け率",    unit: "倍",    min: 1,   max: 3,        step: 0.01 },
  workers: { label: "作業人数",        unit: "人",    min: 1,   max: 10,       step: 1 },
  days:    { label: "作業日数（1台）", unit: "日",    min: 0.1, max: 30,       step: 0.1 },
  labor:   { label: "工賃（1人1日）",  unit: "円",    min: 0,   max: 1000000,  step: 1 },
  misc:    { label: "諸経費（1件）",   unit: "円",    min: 0,   max: 10000000, step: 1 },
};
export const costKeys = Object.keys(costFields);
export const rateColumns = [...costKeys, "revision"].join(",");

export function validCost(key, value) {
  const {min, max, step} = costFields[key];
  const scale = 1 / step;
  return Number.isFinite(value) && value >= min && value <= max &&
    Math.round(value * scale) / scale === value;
}

export function validRate(row, allowLegacy = false) {
  if (!row || typeof row.revision !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.revision)) return false;
  const count = Object.keys(row).length;
  const keys = allowLegacy && count === 2 ? ["price"] : costKeys;
  return count === keys.length + 1 && keys.every(k => row[k] === null || validCost(k, row[k]));
}
