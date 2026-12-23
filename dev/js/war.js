// P138 (war patch, stage 1): who holds which fortress island, and the territory cells of the war view on the chart.
// Nicholas: "A fort you clear is yours: green on the war map at once. It pays nothing and cannot be attacked until you found a city
// on it." The save keeps the islands whose fortress you cleared in S.held (a list of names; an old save simply has none). The
// pirate free ports (S.freePorts, v1.0) count as yours too. Combat (combat.js holdFort) adds to the list; nothing takes from it yet.
import {G} from './state.js?v=08a3c49';
import {ISLANDS, WORLD, EXP_N, EXP_CELL} from './world.js?v=08a3c49';
import {WAR_COLORS, FORTS} from './config.js?v=08a3c49';

export const WAR_COL = WAR_COLORS;
export const heldNames = () => [...new Set([...(G.S.held || []), ...(G.S.freePorts || [])])];
export const isHeld = name => (G.S.held || []).includes(name) || (G.S.freePorts || []).includes(name);
export function hold(name){ const S = G.S; if (!(S.held || []).includes(name)) S.held = [...(S.held || []), name]; }
// The side an island is on, for the war view: 'home' (Kallisto), 'you', 'pirate', 'athens', 'sparta' or 'none' (nobody's land)
// P143: a leader you beat stays beaten (S.leaders = {sparta:<epoch s>}); the pirate king's end is the v1.0 story's (S.chapter). A beaten side
// attacks nobody any more, and its capital shows as yours. Once the whole sea is yours (S.won) all of it is green.
export const leaderDown = s => s === 'pirate' ? (G.S.chapter || 0) >= 1 : !!(G.S.leaders || {})[s];
export function ownerOf(is){
  if (is.port) return 'home';
  if (G.S.won || (is.capital && leaderDown(is.city))) return 'you';
  if (is.fort && !is.camp && (is.fort.owner === 'you' || isHeld(is.name))) return 'you';
  return is.pirate ? 'pirate' : is.city || 'none';
}
// The war view is on by default once you hold a fortress; before that the chart looks as in v1.0. The Filter panel's
// 'War map' box sets it either way (G.settings.mapShow.war).
export function warOn(){ const v = (G.settings.mapShow || {}).war; return v === undefined ? heldNames().length > 0 : !!v; }

// ---- territory cells: one per fortress island, capital and free harbor island, split half way between them (Voronoi) ----
// Worked out once from the map; only the colours change, so the chart redraws its picture of them only when an owner changes.
let cells = null;
export const hasFort = is => !is.capital && !!is.site && (FORTS.pirates.includes(is.name) || !!is.side0);
function clip(poly, a, b){ // keep the part of poly nearer to a than to b
  const mx = (a.x + b.x)/2, my = (a.y + b.y)/2, nx = b.x - a.x, ny = b.y - a.y, f = p => (p[0] - mx)*nx + (p[1] - my)*ny, out = [];
  for (let i = 0; i < poly.length; i++){ const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)){ const t = fp/(fp - fq); out.push([p[0] + (q[0] - p[0])*t, p[1] + (q[1] - p[1])*t]); } }
  return out; }
export function warCells(){
  if (cells) return cells;
  // P143: hasFort asks the map (world.js), not is.fort: the first call comes while the save loads, before combat.js has put any fortress
  // up (P142 did that, and the whole war map had four huge cells until the fix)
  const seeds = ISLANDS.filter(is => is.name && (hasFort(is) || is.capital || is.port || is.neutral));
  cells = seeds.map(is => { let poly = [[0, 0], [WORLD, 0], [WORLD, WORLD], [0, WORLD]];
    for (const o of seeds) if (o !== is && poly.length) poly = clip(poly, is, o);
    return {is, poly}; }).filter(c => c.poly.length > 2);
  return cells; }
// P139 (Nicholas, Dec 9): take a fortress and its whole area shows on the chart, not just the circle around it
export function revealArea(is){
  const cell = warCells().find(c => c.is === is); if (!cell) return false;
  const P = cell.poly, xs = P.map(p => p[0]), ys = P.map(p => p[1]), e = G.explored; let changed = false;
  const inside = (x, y) => { for (let i = 0; i < P.length; i++){ const a = P[i], b = P[(i + 1) % P.length]; if ((b[0] - a[0])*(y - a[1]) - (b[1] - a[1])*(x - a[0]) < 0) return false; } return true; };
  const sign = (() => { let s = 0; for (let i = 0; i < P.length; i++){ const a = P[i], b = P[(i + 1) % P.length]; s += a[0]*b[1] - b[0]*a[1]; } return s; })(); // the cells are convex; this makes the test work either way round
  const ok = sign >= 0 ? inside : (x, y) => { for (let i = 0; i < P.length; i++){ const a = P[i], b = P[(i + 1) % P.length]; if ((b[0] - a[0])*(y - a[1]) - (b[1] - a[1])*(x - a[0]) > 0) return false; } return true; };
  for (let row = Math.max(0, Math.floor(Math.min(...ys)/EXP_CELL)); row <= Math.min(EXP_N - 1, Math.floor(Math.max(...ys)/EXP_CELL)); row++)
    for (let col = Math.max(0, Math.floor(Math.min(...xs)/EXP_CELL)); col <= Math.min(EXP_N - 1, Math.floor(Math.max(...xs)/EXP_CELL)); col++){
      const i = row*EXP_N + col; if (!e[i] && ok((col + .5)*EXP_CELL, (row + .5)*EXP_CELL)){ e[i] = 1; changed = true; } }
  if (changed) G.exploredRev++;
  return changed; }
// P141: the islands whose sea touches this island's sea (their cells share a border), for the war: who can attack whom
const nb = new Map();
export function neighbours(is){ if (nb.has(is)) return nb.get(is);
  const seeds = warCells().map(c => c.is), out = seeds.filter(o => { if (o === is) return false; const mx = (is.x + o.x)/2, my = (is.y + o.y)/2, d = Math.hypot(mx - is.x, my - is.y);
    return Math.hypot(is.x - o.x, is.y - o.y) < 9000 && seeds.every(k => k === is || k === o || Math.hypot(mx - k.x, my - k.y) > d*1.02); });
  nb.set(is, out); return out; }
// a short key of every cell's owner: when it changes, the chart paints its cells again
export const ownersKey = () => warCells().map(c => ownerOf(c.is)[0]).join('') + ['athens', 'sparta', 'pirate'].map(s => leaderDown(s) ? 1 : 0).join('');
