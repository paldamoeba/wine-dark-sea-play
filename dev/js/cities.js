// P140 (war patch step 2): your own cities. Nicholas: "Pay to build a city on a cleared fort. It becomes a second Kallisto."
// G.S.cities = {Paros:{ready:<epoch s>, lv:{storage, stores, trade}, t:<epoch s, paid up to>, bank:<drachmae waiting>}}
// Found one at the harbor of an island you hold (a cleared fortress or a free port). It is built in real time, so it keeps going
// while the game is closed; then it pays every hour into its treasury, at most CITY.hold seconds' worth, until you collect.
import {CITY, WAR3} from './config.js?v=08a3c49';
import {G} from './state.js?v=08a3c49';
import {HARBORS} from './world.js?v=08a3c49';
import {isHeld} from './war.js?v=08a3c49';

const now = () => Date.now()/1000;
export const cities = () => G.S.cities || (G.S.cities = {});
export const cityOf = name => cities()[name] || null;
export const cityReady = name => { const c = cityOf(name); return !!(c && now() >= c.ready); };
export const buildLeft = name => { const c = cityOf(name); return c ? Math.max(0, c.ready - now()) : 0; };
export const cityCount = () => Object.keys(cities()).length;
// P141: a city you lost in a siege costs only WAR3.rebuild to build again (its upgrades are gone)
export const foundCost = (name) => name && (G.S.lost || []).includes(name) ? WAR3.rebuild : CITY.found + CITY.step*cityCount();
export const canFoundAt = h => !!(h && !h.is.port && isHeld(h.is.name) && !cityOf(h.is.name));
export const upLevel = (name, k) => ((cityOf(name) || {}).lv || {})[k] || 0;
export const upCost = (name, k) => CITY.ups[k].cost[upLevel(name, k)] ?? null; // null = top level
export const rateOf = name => !cityReady(name) ? 0 : CITY.base + Object.keys(CITY.ups).reduce((n, k) => n + CITY.ups[k].per*upLevel(name, k), 0);
export const cityRate = () => Object.keys(cities()).reduce((n, k) => n + rateOf(k), 0);
// is this harbor one of your home bases (Kallisto or a finished city of yours)?
export const homeBase = h => !!(h && (h.is.port || cityReady(h.is.name)));
export const harborOf = name => HARBORS.find(h => h.is.name === name) || null;
export const yourHarbors = () => [HARBORS[0], ...Object.keys(cities()).filter(cityReady).map(harborOf).filter(Boolean)];

// Pay every city up to now. Each treasury holds at most CITY.hold seconds of its own pay.
export function accrue(){
  const t = now(); let added = 0;
  for (const [name, c] of Object.entries(cities())){
    const from = Math.max(c.t || c.ready, c.ready); if (t <= from){ continue; }
    const r = rateOf(name), cap = r*CITY.hold/3600, before = c.bank || 0;
    c.bank = Math.min(cap, before + r*(t - from)/3600); c.t = t; added += c.bank - before; }
  return added; }
export const bank = () => Math.floor(Object.values(cities()).reduce((n, c) => n + (c.bank || 0), 0));
export const full = () => Object.keys(cities()).some(n => rateOf(n) && (cityOf(n).bank || 0) >= rateOf(n)*CITY.hold/3600 - 1);
// extra: what else came in while you were away (captains, the crew's fishing), doubled too by the video on the While you were away page
export function collect(double, extra = 0){ accrue(); const b = bank(), pay = b + (double ? Math.min(b + extra, CITY.videoMax) : 0); if (!pay) return 0;
  for (const c of Object.values(cities())) c.bank = 0; G.S.gold += pay; return pay; }

export function found(h){ const cost = foundCost(h && h.is.name); if (!canFoundAt(h) || G.S.gold < cost) return false;
  G.S.gold -= cost; G.S.lost = (G.S.lost || []).filter(n => n !== h.is.name); const t = now(); cities()[h.is.name] = {ready:t + CITY.build, lv:{}, t:t + CITY.build, bank:0, founded:t}; return true; }
export function skipBuild(name){ const c = cityOf(name); if (c && c.ready > now()){ c.ready = Math.max(now(), c.ready - CITY.skip); c.t = c.ready; } }
export function upgrade(name, k){ accrue(); const cost = upCost(name, k); if (!cityReady(name) || cost == null || G.S.gold < cost) return false;
  G.S.gold -= cost; const c = cityOf(name); c.lv = {...(c.lv || {}), [k]:upLevel(name, k) + 1}; return true; }
export const hms = s => { s = Math.ceil(s); const h = Math.floor(s/3600), m = Math.floor(s % 3600/60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
