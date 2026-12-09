// P138 (war patch, stage 1): who holds which fortress island, and the territory cells of the war view on the chart.
// Nicholas: "A fort you clear is yours: green on the war map at once. It pays nothing and cannot be attacked until you found a city
// on it." The save keeps the islands whose fortress you cleared in S.held (a list of names; an old save simply has none). The
// pirate free ports (S.freePorts, v1.0) count as yours too. Combat (combat.js holdFort) adds to the list; nothing takes from it yet.
import {G} from './state.js?v=98f7895';
import {ISLANDS, WORLD} from './world.js?v=98f7895';
import {WAR_COLORS} from './config.js?v=98f7895';

export const WAR_COL = WAR_COLORS;
export const heldNames = () => [...new Set([...(G.S.held || []), ...(G.S.freePorts || [])])];
export const isHeld = name => (G.S.held || []).includes(name) || (G.S.freePorts || []).includes(name);
export function hold(name){ const S = G.S; if (!(S.held || []).includes(name)) S.held = [...(S.held || []), name]; }
// The side an island is on, for the war view: 'home' (Kallisto), 'you', 'pirate', 'athens', 'sparta' or 'none' (nobody's land)
export function ownerOf(is){
  if (is.port) return 'home';
  if (is.fort && !is.camp && (is.fort.owner === 'you' || isHeld(is.name))) return 'you';
  return is.pirate ? 'pirate' : is.city || 'none';
}
// The war view is on by default once you hold a fortress; before that the chart looks as in v1.0. The Filter panel's
// 'War map' box sets it either way (G.settings.mapShow.war).
export function warOn(){ const v = (G.settings.mapShow || {}).war; return v === undefined ? heldNames().length > 0 : !!v; }

// ---- territory cells: one per fortress island, capital and free harbor island, split half way between them (Voronoi) ----
// Worked out once from the map; only the colours change, so the chart redraws its picture of them only when an owner changes.
let cells = null;
function clip(poly, a, b){ // keep the part of poly nearer to a than to b
  const mx = (a.x + b.x)/2, my = (a.y + b.y)/2, nx = b.x - a.x, ny = b.y - a.y, f = p => (p[0] - mx)*nx + (p[1] - my)*ny, out = [];
  for (let i = 0; i < poly.length; i++){ const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)){ const t = fp/(fp - fq); out.push([p[0] + (q[0] - p[0])*t, p[1] + (q[1] - p[1])*t]); } }
  return out; }
export function warCells(){
  if (cells) return cells;
  const seeds = ISLANDS.filter(is => is.name && ((is.fort && !is.camp) || is.capital || is.port || is.neutral));
  cells = seeds.map(is => { let poly = [[0, 0], [WORLD, 0], [WORLD, WORLD], [0, WORLD]];
    for (const o of seeds) if (o !== is && poly.length) poly = clip(poly, is, o);
    return {is, poly}; }).filter(c => c.poly.length > 2);
  return cells; }
// a short key of every cell's owner: when it changes, the chart paints its cells again
export const ownersKey = () => warCells().map(c => ownerOf(c.is)[0]).join('');
