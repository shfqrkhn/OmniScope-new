const INVALID = Object.freeze({ error: 'INVALID' });

/** Packet-defined unit groups (P10), in registry order. */
export const UNIT_GROUPS = Object.freeze({
  length: Object.freeze(['mm', 'cm', 'm', 'km', 'in', 'ft', 'yd', 'mi']),
  mass: Object.freeze(['mg', 'g', 'kg', 't', 'oz', 'lb']),
  volume: Object.freeze(['ml', 'l', 'm3', 'floz', 'gal']),
  temperature: Object.freeze(['c', 'f', 'k']),
});

/** Definitional factors to each linear group's base unit. */
const LINEAR_FACTORS = {
  length: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 },
  mass: { mg: 0.000001, g: 0.001, kg: 1, t: 1000, oz: 0.028349523125, lb: 0.45359237 },
  volume: { ml: 0.001, l: 1, m3: 1000, floz: 0.0295735295625, gal: 3.785411784 },
};

/** @type {Map<string, {group: string, factor: number}>} */
const LINEAR_UNITS = new Map();
for (const [group, factors] of Object.entries(LINEAR_FACTORS)) {
  for (const [unit, factor] of Object.entries(factors)) {
    LINEAR_UNITS.set(unit, { group, factor });
  }
}
const TEMPERATURE_UNITS = new Set(UNIT_GROUPS.temperature);

/**
 * @param {unknown} unit candidate unit symbol
 * @returns {string | null} normalized symbol, or null when not a
 * non-blank string
 */
function normalizeUnit(unit) {
  if (typeof unit !== 'string') return null;
  const normalized = unit.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

/**
 * Convert a finite numeric quantity between packet-defined units.
 * Symbols are trimmed and case-insensitive; same-unit conversion
 * returns the value unchanged. Linear groups convert via
 * `value * factor[from] / factor[to]`; temperature is affine via
 * celsius. Cross-category pairs, unknown units, and non-finite or
 * non-number values are INVALID.
 *
 * @param {number} value caller-supplied quantity
 * @param {string} fromUnit source unit symbol
 * @param {string} toUnit target unit symbol
 * @returns {{value: number} | {error: 'INVALID'}}
 */
export function convertUnit(value, fromUnit, toUnit) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return INVALID;
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (from === null || to === null) return INVALID;
  const fromLinear = LINEAR_UNITS.get(from);
  const toLinear = LINEAR_UNITS.get(to);
  const fromTemp = TEMPERATURE_UNITS.has(from);
  const toTemp = TEMPERATURE_UNITS.has(to);
  if (fromTemp !== toTemp) return INVALID;
  if (!fromTemp && (fromLinear === undefined || toLinear === undefined || fromLinear.group !== toLinear.group)) {
    return INVALID;
  }
  if (from === to) return { value };
  if (fromTemp) {
    let celsius = from === 'c' ? value : from === 'f' ? ((value - 32) * 5) / 9 : value - 273.15;
    if (!Number.isFinite(celsius) && from === 'f') celsius = ((value - 32) / 9) * 5;
    let converted = to === 'c' ? celsius : to === 'f' ? (celsius * 9) / 5 + 32 : celsius + 273.15;
    if (!Number.isFinite(converted) && to === 'f') converted = (celsius / 5) * 9 + 32;
    return Number.isFinite(converted) ? { value: converted } : INVALID;
  }
  const primary = (value * fromLinear.factor) / toLinear.factor;
  if (Number.isFinite(primary)) return { value: primary };
  const scaled = (value / toLinear.factor) * fromLinear.factor;
  return Number.isFinite(scaled) ? { value: scaled } : INVALID;
}
