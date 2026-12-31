const INVALID = Object.freeze({ error: 'INVALID' });

const MAX_DIMENSION = 2048;
const MAX_POINTS = 10000;

/**
 * @typedef {object} CanvasPoint
 * @property {number} x
 * @property {number} y
 */

/**
 * @typedef {object} Stroke
 * @property {CanvasPoint[]} points
 */

/**
 * @typedef {object} CanvasState
 * @property {number} width
 * @property {number} height
 * @property {Stroke[]} strokes
 */

/**
 * @param {CanvasPoint} point candidate point
 * @returns {boolean} true when finite numeric x/y are present
 */
function isValidPoint(point) {
  return (
    point !== null &&
    typeof point === 'object' &&
    typeof point.x === 'number' &&
    Number.isFinite(point.x) &&
    typeof point.y === 'number' &&
    Number.isFinite(point.y)
  );
}

/**
 * @param {Stroke} stroke candidate stroke
 * @param {number} [width] canvas width bound (inclusive) when given
 * @param {number} [height] canvas height bound (inclusive) when given
 * @returns {boolean} true when 1..10000 valid points (in bounds when given)
 */
function isValidStroke(stroke, width, height) {
  if (stroke === null || typeof stroke !== 'object') return false;
  if (!Array.isArray(stroke.points) || stroke.points.length < 1 || stroke.points.length > MAX_POINTS) return false;
  for (const point of stroke.points) {
    if (!isValidPoint(point)) return false;
    if (width !== undefined && (point.x < 0 || point.x > width)) return false;
    if (height !== undefined && (point.y < 0 || point.y > height)) return false;
  }
  return true;
}

/**
 * @param {CanvasState} canvas candidate canvas
 * @returns {boolean} true when dimensions and strokes are consistent
 */
function isValidCanvas(canvas) {
  if (canvas === null || typeof canvas !== 'object') return false;
  if (!Number.isInteger(canvas.width) || canvas.width < 1 || canvas.width > MAX_DIMENSION) return false;
  if (!Number.isInteger(canvas.height) || canvas.height < 1 || canvas.height > MAX_DIMENSION) return false;
  if (!Array.isArray(canvas.strokes)) return false;
  for (let i = 0; i < canvas.strokes.length; i++) {
    if (!Object.hasOwn(canvas.strokes, i)) return false;
    if (!isValidStroke(canvas.strokes[i], canvas.width, canvas.height)) return false;
  }
  return true;
}

/**
 * Create an empty drawing canvas.
 *
 * @param {number} width integer 1..2048
 * @param {number} height integer 1..2048
 * @returns {CanvasState | {error: 'INVALID'}}
 */
export function createCanvas(width, height) {
  if (!Number.isInteger(width) || width < 1 || width > MAX_DIMENSION) return INVALID;
  if (!Number.isInteger(height) || height < 1 || height > MAX_DIMENSION) return INVALID;
  return { width, height, strokes: [] };
}

/**
 * Append one stroke purely. Points must be finite and inside the
 * canvas bounds (inclusive); the input canvas is not mutated.
 *
 * @param {CanvasState} canvas a canvas from createCanvas/addStroke
 * @param {CanvasPoint[]} points 1..10000 finite in-bounds points
 * @returns {CanvasState | {error: 'INVALID'}}
 */
export function addStroke(canvas, points) {
  if (!isValidCanvas(canvas)) return INVALID;
  const stroke = { points };
  if (!isValidStroke(stroke, canvas.width, canvas.height)) return INVALID;
  return {
    width: canvas.width,
    height: canvas.height,
    strokes: [...canvas.strokes, { points: points.map((p) => ({ x: p.x, y: p.y })) }],
  };
}

/**
 * Exact bounds of one stroke.
 *
 * @param {Stroke} stroke a stroke value
 * @returns {{minX: number, minY: number, maxX: number, maxY: number} | {error: 'INVALID'}}
 */
export function strokeBounds(stroke) {
  if (!isValidStroke(stroke)) return INVALID;
  let minX = stroke.points[0].x;
  let minY = stroke.points[0].y;
  let maxX = stroke.points[0].x;
  let maxY = stroke.points[0].y;
  for (const point of stroke.points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Overall bounds across all strokes, or null for an empty canvas.
 *
 * @param {CanvasState} canvas a canvas value
 * @returns {{bounds: {minX: number, minY: number, maxX: number, maxY: number} | null} | {error: 'INVALID'}}
 */
export function canvasBounds(canvas) {
  if (!isValidCanvas(canvas)) return INVALID;
  if (canvas.strokes.length === 0) return { bounds: null };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of canvas.strokes) {
    for (const point of stroke.points) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
  }
  return { bounds: { minX, minY, maxX, maxY } };
}

/**
 * Total Euclidean path length of one stroke (single point = 0).
 *
 * @param {Stroke} stroke a stroke value
 * @returns {{length: number} | {error: 'INVALID'}}
 */
export function strokeLength(stroke) {
  if (!isValidStroke(stroke)) return INVALID;
  let length = 0;
  for (let i = 1; i < stroke.points.length; i++) {
    length += Math.hypot(stroke.points[i].x - stroke.points[i - 1].x, stroke.points[i].y - stroke.points[i - 1].y);
  }
  return { length };
}

/**
 * Simplify a stroke with Ramer–Douglas–Peucker: endpoints are
 * always kept; interior points survive only when their
 * perpendicular distance to the current chord is strictly greater
 * than the tolerance (splitting at the farthest point, first
 * maximum on ties). Returns a new stroke; input unmutated.
 *
 * @param {Stroke} stroke a stroke value
 * @param {number} tolerance finite >= 0
 * @returns {Stroke | {error: 'INVALID'}}
 */
export function simplifyStroke(stroke, tolerance) {
  if (!isValidStroke(stroke)) return INVALID;
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) return INVALID;
  const points = stroke.points;
  if (points.length <= 2) return { points: points.map((p) => ({ x: p.x, y: p.y })) };
  const keep = new Array(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  /** @type {Array<[number, number]>} */
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const range = stack.pop();
    const first = range[0];
    const last = range[1];
    const a = points[first];
    const b = points[last];
    let maxDist = -1;
    let maxIndex = -1;
    for (let i = first + 1; i < last; i++) {
      const p = points[i];
      const scale = Math.max(Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y), Math.abs(p.x), Math.abs(p.y));
      let dist = 0;
      if (scale > 0) {
        const rx = p.x / scale - a.x / scale;
        const ry = p.y / scale - a.y / scale;
        const dx = b.x / scale - a.x / scale;
        const dy = b.y / scale - a.y / scale;
        const chord = Math.hypot(dx, dy);
        dist = (chord === 0 ? Math.hypot(rx, ry) : Math.abs(rx * dy - ry * dx) / chord) * scale;
      }
      if (dist > maxDist) {
        maxDist = dist;
        maxIndex = i;
      }
    }
    if (maxIndex !== -1 && maxDist > tolerance) {
      keep[maxIndex] = true;
      stack.push([first, maxIndex], [maxIndex, last]);
    }
  }
  return { points: points.filter((_, i) => keep[i]).map((p) => ({ x: p.x, y: p.y })) };
}
