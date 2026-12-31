const INVALID = Object.freeze({ error: 'INVALID' });

const MIN_POINTS = 2;
const MAX_POINTS = 500;
const MAX_DIMENSION = 10000;

const round2 = (v) => {
  const r = Math.round(v * 100) / 100;
  return r === 0 ? 0 : r;
};

/**
 * @param {unknown} points candidate point list
 * @returns {boolean} true when 2..500 points carry unique non-blank
 * labels and finite numeric values
 */
function isValidPoints(points) {
  if (!Array.isArray(points) || points.length < MIN_POINTS || points.length > MAX_POINTS) return false;
  const seen = new Set();
  for (const point of points) {
    if (point === null || typeof point !== 'object') return false;
    if (typeof point.label !== 'string' || point.label.trim().length === 0) return false;
    if (seen.has(point.label)) return false;
    seen.add(point.label);
    if (typeof point.value !== 'number' || !Number.isFinite(point.value)) return false;
  }
  return true;
}

/**
 * Parse a pasted two-column CSV series (`label,value` per line).
 * Lines split on LF/CRLF/CR and blank lines are ignored. The first
 * non-blank line may be a `label,value` header (case-insensitive).
 * Each data line must have exactly two comma cells (no quoted-field
 * support); labels are trimmed, non-blank, and unique; values are
 * non-blank finite numbers.
 *
 * @param {string} text caller-supplied CSV text
 * @returns {{points: Array<{label: string, value: number}>} | {error: 'INVALID'}}
 */
export function parseSeriesCsv(text) {
  if (typeof text !== 'string') return INVALID;
  /** @type {Array<{label: string, value: number}>} */
  const points = [];
  const seen = new Set();
  let firstLine = true;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim().length === 0) continue;
    const cells = line.split(',').map((cell) => cell.trim());
    if (firstLine) {
      firstLine = false;
      if (cells.length === 2 && cells[0].toLowerCase() === 'label' && cells[1].toLowerCase() === 'value') {
        continue;
      }
    }
    if (cells.length !== 2) return INVALID;
    const [label, valueText] = cells;
    if (label.length === 0 || seen.has(label)) return INVALID;
    if (valueText.length === 0) return INVALID;
    const value = Number(valueText);
    if (!Number.isFinite(value)) return INVALID;
    seen.add(label);
    points.push({ label, value });
  }
  if (points.length < MIN_POINTS || points.length > MAX_POINTS) return INVALID;
  return { points };
}

/**
 * Summarize a validated point list. Min/max keep the first
 * occurrence on ties.
 *
 * @param {Array<{label: string, value: number}>} points validated points
 * @returns {{count: number, minLabel: string, minValue: number, maxLabel: string, maxValue: number, average: number, firstValue: number, lastValue: number, range: number} | {error: 'INVALID'}}
 */
export function summarizeSeries(points) {
  if (!isValidPoints(points)) return INVALID;
  let min = points[0];
  let max = points[0];
  let sum = 0;
  for (const point of points) {
    if (point.value < min.value) min = point;
    if (point.value > max.value) max = point;
    sum += point.value;
  }
  const scale = Math.max(Math.abs(min.value), Math.abs(max.value));
  const average = Number.isFinite(sum)
    ? sum / points.length
    : (points.reduce((acc, point) => acc + point.value / scale, 0) / points.length) * scale;
  return {
    count: points.length,
    minLabel: min.label,
    minValue: min.value,
    maxLabel: max.label,
    maxValue: max.value,
    average,
    firstValue: points[0].value,
    lastValue: points[points.length - 1].value,
    range: max.value - min.value,
  };
}

/**
 * Scale a validated point list into polyline coordinates: x evenly
 * spaced between padding and width-padding; y inverted (min_value
 * at height-padding, max_value at padding); a flat series centers
 * at height/2. Coordinates round to 2 decimals.
 *
 * @param {Array<{label: string, value: number}>} points validated points
 * @param {number} width finite, 0 < width <= 10000
 * @param {number} height finite, 0 < height <= 10000
 * @param {number} [padding] finite >= 0 with 2*padding < width and < height
 * @returns {{coords: Array<{x: number, y: number}>} | {error: 'INVALID'}}
 */
export function scaleSeries(points, width, height, padding = 0) {
  if (!isValidPoints(points)) return INVALID;
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0 || width > MAX_DIMENSION) {
    return INVALID;
  }
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0 || height > MAX_DIMENSION) {
    return INVALID;
  }
  if (typeof padding !== 'number' || !Number.isFinite(padding) || padding < 0) return INVALID;
  if (2 * padding >= width || 2 * padding >= height) return INVALID;
  let min = points[0].value;
  let max = points[0].value;
  for (const point of points) {
    if (point.value < min) min = point.value;
    if (point.value > max) max = point.value;
  }
  const range = max - min;
  const normalized = (/** @type {number} */ value) =>
    Number.isFinite(range) ? (value - min) / range : (value / 2 - min / 2) / (max / 2 - min / 2);
  const coords = points.map((point, i) => {
    const x = round2(padding + (i * (width - 2 * padding)) / (points.length - 1));
    const y =
      range === 0 ? round2(height / 2) : round2(height - padding - normalized(point.value) * (height - 2 * padding));
    return { x, y };
  });
  return { coords };
}
