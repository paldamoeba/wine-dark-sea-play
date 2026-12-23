// Things to do: the first-voyage goals, the request board in every harbor, and messages in bottles (coins, notes, treasure maps).
// Other modules report what happens with progress(type, kind, n): 'catch', 'sell', 'wood', 'salvage', 'sink', 'build', 'board', 'camp', 'fort'.
import {FISH, GOALS, REQUESTS, BOTTLES, SHIPS, STARTER_GOALS, CAMPS, PLANS, REVEAL, LAIR_NEED} from './config.js?v=08a3c49';
import {WORLD, ISLANDS, HARBORS, landDist, rng, hash, waveAt, zoneAt} from './world.js?v=08a3c49';
import {G, save, ship, lvl, rank, gain, putAboard, reveal, stat} from './state.js?v=08a3c49';
import {scene} from './scene.js?v=08a3c49';
import {mesh} from './models.js?v=08a3c49';
import {toast} from './ui.js?v=08a3c49';
import {sfx} from './audio.js?v=08a3c49';

const T = window.THREE;
const named = ISLANDS.filter(i => i.name && !i.frame && !i.port);
const pick = (R, a) => a[Math.floor(R()*a.length)];

// ---- first voyages: one goal at a time ----
// a camp goal is met once that camp is burnt, or once you already hold the plans it would give
// a plans goal is met once you have every piece (or the plans are studied, or the ship is already yours)
const planHeld = (S, t) => (S.plans || []).includes(t) || (S.owned || []).includes(t) || ((S.pieces || {})[t] || 0) >= PLANS[t].pieces;
const campMet = (S, isle) => { const c = CAMPS.find(c => c.isle === isle); return (S.camps || []).includes(isle) || !!(c && c.plans && (S.plans || []).includes(c.plans)); };
export function goal(){
  const S = G.S;
  if (rank() >= 1 && (S.goal || 0) < STARTER_GOALS) S.goal = STARTER_GOALS; // past the rowboat already: no starter goals
  // a ship you already own counts as built, an upgrade you already have as bought
  for (let g = GOALS[S.goal || 0]; g && ((g.t === 'build' && g.kind && (S.owned || [...Array(S.tier + 1).keys()]).some(t => SHIPS[t].model === g.kind)) || (g.t === 'upgrade' && lvl(g.kind) > 0) || (g.t === 'camp' && campMet(S, g.kind)) || (g.t === 'piece' && planHeld(S, g.kind))); g = GOALS[S.goal]){ S.goal = (S.goal || 0) + 1; S.goalN = 0; }
  return GOALS[S.goal || 0] || null;
}
function goalStep(type, kind, n){
  const g = goal(); if (!g || g.t !== type || (g.kind && g.kind !== kind)) return;
  G.S.goalN = (G.S.goalN || 0) + n;
  if (G.S.goalN >= g.n){ G.S.goal = (G.S.goal || 0) + 1; G.S.goalN = 0; owe(g.text, g.gold); } // P59: no message: a check mark pops on the Quests button (ui.js)
}

// ---- requests ----
// type: catch (kind, n) · deliver (kind, n, to harbor) · salvage (n) · wood (n) · visit (to island) · sink (kind, n)
let seed = 1;
function makeOffer(){
  const S = G.S, R = rng((S.reqSeed = (S.reqSeed || 7) + 1)*7919 + seed++), who = pick(R, REQUESTS.who);
  const types = ['catch', 'catch', 'deliver', 'salvage', 'wood', 'visit', ...(rank() >= 1 ? ['sink', 'deliver'] : [])], t = pick(R, types);
  const fish = rank() >= 1 && R() < .4 ? 'swordfish' : R() < .55 ? 'sardine' : 'tuna', fn = n => n > 1 ? FISH[fish].label.toLowerCase() + (fish === 'tuna' || fish === 'swordfish' ? '' : 's') : FISH[fish].label.toLowerCase();
  if (t === 'catch'){ const n = fish === 'sardine' ? 100 + 25*Math.floor(R()*5) : 1 + Math.floor(R()*3); // P145: sardines by the hundred
    return {t, kind:fish, n, got:0, gold:Math.round(n*FISH[fish].job*1.5 + 6), text:`Catch ${n} ${fn(n)}`, who}; }
  const reach = rank() >= 1 ? Infinity : 6500, close = o => Math.hypot(o.x - S.x, o.y - S.y) < reach; // the rowboat gets jobs near home
  if (t === 'deliver'){ const hs = HARBORS.filter(h => (!G.dock || h !== G.dock.h) && close(h.dock)), h = hs.length ? pick(R, hs) : HARBORS[0], n = fish === 'sardine' ? 100 + 50*Math.floor(R()*3) : 1 + Math.floor(R()*2);
    return {t, kind:fish, n, to:h.is.name, gold:Math.round(n*FISH[fish].job*2 + 12), text:`Bring ${n} ${fn(n)} to ${h.is.name}`, who}; }
  if (t === 'salvage'){ const n = 2 + Math.floor(R()*3); return {t, n:n*5, got:0, gold:n*5 + 6, text:`Salvage ${n*5} wood from wrecks`, who}; }
  if (t === 'wood'){ const n = 3 + Math.floor(R()*3); return {t, n:n*4, got:0, gold:n*4 + 4, text:`Cut ${n*4} cypress wood`, who}; }
  if (t === 'visit'){ const near = named.filter(close), is = pick(R, near.length ? near : named), far = Math.hypot(is.x - G.S.x, is.y - G.S.y);
    return {t, to:is.name, n:1, got:0, gold:Math.round(14 + far/350), text:`Sail to ${is.name} with a letter`, who}; }
  return {t:'sink', kind:'skiff', n:1, got:0, gold:45, text:'Sink a pirate skiff', who};
}
export function board(){ const S = G.S; S.board = S.board || []; while (S.board.length < REQUESTS.offers) S.board.push(makeOffer()); return S.board; }
export const active = () => G.S.reqs || [];
export function accept(i){
  const S = G.S; if (active().length >= REQUESTS.max) return false;
  const r = board()[i]; S.reqs = [...active(), r]; S.board.splice(i, 1, makeOffer());
  toast(`New job: ${r.text}`, 2.5); progress('board', null, 1); save(); return true;
}
export function decline(i){ board().splice(i, 1, makeOffer()); }
export function drop(i){ G.S.reqs = active().filter((_, k) => k !== i); }
// P92 (Nicholas): a finished goal or job doesn't pay by itself. Its reward waits in Quests > Jobs until you tap Collect,
// so you see what you earned and choose when to take it. (A delivery pays when you hand it over in the harbor.)
export const claims = () => G.S.claims || (G.S.claims = []);
function owe(text, gold){ claims().push({text, gold, t:Date.now()}); sfx('chime'); G.doneT = 5; G.S.questNew = true; stat('quests'); }
export function collect(i){ const c = claims()[i]; if (!c) return 0; claims().splice(i, 1); G.S.gold += c.gold; sfx('coins'); save(); return c.gold; }
function finish(r, paid){ G.S.reqs = active().filter(q => q !== r);
  if (paid){ G.S.gold += r.gold; sfx('chime'); setTimeout(() => sfx('coins'), 500); G.doneT = 5; stat('quests'); } else owe(r.text, r.gold);
  save(); }
// Deliveries are handed over in the harbor.
export const canDeliver = (r, h) => r.t === 'deliver' && h && h.is.name === r.to && (G.S.cargo[r.kind] || 0) >= r.n;
export function deliver(i, h){ const r = active()[i]; if (!canDeliver(r, h)) return; G.S.cargo[r.kind] -= r.n; finish(r, true); }

export function progress(type, kind, n = 1){
  if (type === 'catch') stat('fish', n); else if (type === 'wood' || type === 'salvage') stat('wood', n);
  goalStep(type, kind, n);
  for (const r of [...active()]){
    if (r.t !== type || r.t === 'deliver' || (r.kind && r.kind !== kind)) continue;
    r.got += n; if (r.got >= r.n) finish(r);
  }
}
// The line under the top bar: the current goal, or the first job you have taken.
export function pillText(){
  const g = goal(), ch = (G.S.lairChart || []).length;
  if (g && g.t === 'boss' && ch < LAIR_NEED) return `${g.text} (${ch}/${LAIR_NEED} pieces)`;
  if (g) return `${g.text}${g.n > 1 ? ` (${G.S.goalN || 0}/${g.n})` : ''}`;
  const r = active()[0]; if (!r) return 'No job yet. Harbors have request boards.';
  return r.t === 'deliver' ? `${r.text} (${Math.min(r.n, G.S.cargo[r.kind] || 0)}/${r.n} aboard)` : `${r.text}${r.n > 1 ? ` (${r.got}/${r.n})` : ''}`;
}

// ---- bottles ----
function bottleModel(){
  const g = new T.Group(), glass = {transparent:true, opacity:.8};
  const body = mesh(new T.CylinderGeometry(3.2, 3.2, 12, 8), '#8fcdb0', glass); g.add(body);
  const neck = mesh(new T.CylinderGeometry(1.3, 2.4, 5, 8), '#8fcdb0', glass); neck.position.y = 8.5; g.add(neck);
  const cork = mesh(new T.CylinderGeometry(1.5, 1.4, 2.6, 6), '#b58a55'); cork.position.y = 12; g.add(cork);
  const note = mesh(new T.CylinderGeometry(1.8, 1.8, 8, 6), '#efe4c8'); g.add(note);
  g.rotation.z = 1.35; return g;
}
const B = {obj:bottleModel(), on:false, x:0, y:0, life:0};
B.obj.visible = false; scene.add(B.obj);
export const bottle = B;
function spawnBottle(){
  const S = G.S;
  for (let k=0;k<12;k++){ const a = S.a + (Math.random() - .5)*1.6, d = BOTTLES.dist[0] + Math.random()*(BOTTLES.dist[1] - BOTTLES.dist[0]);
    const x = S.x + Math.cos(a)*d, y = S.y + Math.sin(a)*d;
    if (x < 100 || y < 100 || x > WORLD - 100 || y > WORLD - 100 || landDist(x, y) < 80) continue;
    Object.assign(B, {on:true, x, y, life:BOTTLES.life}); B.obj.visible = true; return; }
}
function openBottle(){
  const S = G.S, roll = Math.random(); sfx('bottle'); stat('bottles');
  if (roll < BOTTLES.coins){ const c = BOTTLES.gold[0] + Math.floor(Math.random()*(BOTTLES.gold[1] - BOTTLES.gold[0] + 1)); S.gold += c; toast(`Bottle: +${c}`, 3.5); }
  else if (roll < BOTTLES.coins + BOTTLES.map && !S.treasure){
    const spot = beachSpot(1500, 3700);
    if (spot){ S.treasure = {...spot, land:true, gold:Math.round(25 + spot.far/60 + Math.random()*20)}; // the farther it is, the more it's worth
      // P65: you hold a map of the place, so you know what's around it too; a bubble on the chart shows there's something new
      reveal(spot.x, spot.y, REVEAL.map); S.mapNew = true; toast('Treasure map!', 3); }
    if (!S.treasure){ S.gold += 6; toast('Bottle: +6', 2); }
  } else toast(`A note in a bottle: "${BOTTLES.notes[Math.floor(Math.random()*BOTTLES.notes.length)]}"`, 6);
  save();
}

// ---- treasure: buried just above the waterline on an island beach, with a red X in the sand ----
// A spot on some island's shore between near and far from you (not Kallisto, not the mainland).
function beachSpot(near, far){
  const S = G.S, isles = ISLANDS.filter(is => !is.frame && !is.port && Math.hypot(is.x - S.x, is.y - S.y) > near && Math.hypot(is.x - S.x, is.y - S.y) < far);
  for (let k=0;k<30 && isles.length;k++){
    const is = isles[Math.floor(Math.random()*isles.length)], a = Math.random()*6.28, c = Math.cos(a), s = Math.sin(a);
    let r = 0; while (r < is.r*2 && landDist(is.x + c*r, is.y + s*r) < 0) r += 6; // walk out from the middle to the waterline
    const x = is.x + c*(r - 28), y = is.y + s*(r - 28);
    if (r >= is.r*2 || landDist(x, y) > -14 || landDist(is.x + c*(r + 120), is.y + s*(r + 120)) < 60) continue; // open water in front of it
    return {x, y, name:is.name || '', far:Math.hypot(x - S.x, y - S.y)};
  }
  return null;
}
function chestModel(){
  const g = new T.Group();
  const box = mesh(new T.BoxGeometry(14, 9, 10), '#8a5a30'); box.position.y = 2; g.add(box);
  const x = new T.Group(); [1, -1].forEach(s => { const b = mesh(new T.BoxGeometry(26, .6, 4), '#c64a3c'); b.rotation.y = s*.8; x.add(b); });
  x.scale.setScalar(1.9); x.position.y = -.2; g.add(x); g.userData.x = x;
  const lid = mesh(new T.CylinderGeometry(5, 5, 14, 8, 1, false, 0, Math.PI), '#9b6b3a'); lid.rotation.z = Math.PI/2; lid.position.y = 6.5; g.add(lid);
  const band = mesh(new T.BoxGeometry(2.2, 12, 10.6), '#dcb453'); band.position.y = 4; g.add(band);
  return g;
}
const chest = chestModel(); chest.visible = false; scene.add(chest);

// ---- treasure islands (P52): every small wild island in the Shallows without a bandit camp has a chest buried on its beach,
// a red X in the sand. Sail up close to dig it out; a new one is buried there 15 minutes (of play) later. S.dug[name] = when.
const REBURY = 900;
function islandBeach(is, seed){ const R = rng(seed);
  for (let k=0;k<40;k++){ const a = R()*6.28, c = Math.cos(a), s = Math.sin(a); let r = 0; while (r < is.r*2 && landDist(is.x + c*r, is.y + s*r) < 0) r += 6;
    const x = is.x + c*(r - 26), y = is.y + s*(r - 26); if (r >= is.r*2 || landDist(x, y) > -12 || landDist(is.x + c*(r + 120), is.y + s*(r + 120)) < 60) continue; return {x, y}; }
  return null; }
export const TREASURE_ISLES = ISLANDS.filter(is => is.wild && zoneAt(is.x, is.y) === 0 && !CAMPS.some(c => c.isle === is.name))
  .map((is, i) => { const p = islandBeach(is, 900 + i*17); return p && {is, ...p, m:(() => { const m = chestModel(); m.visible = false; scene.add(m); return m; })()}; }).filter(Boolean);
export const chestReady = t => { const d = (G.S.dug || {})[t.is.name]; return d == null || (G.S.playSeconds || 0) - d > REBURY; };
function updateIsleChests(){
  const S = G.S, reach = 75 + ship().beam*1.5;
  for (const t of TREASURE_ISLES){ const d = Math.hypot(t.x - S.x, t.y - S.y), ready = chestReady(t);
    t.m.visible = ready && d < 1500; if (!t.m.visible) continue;
    t.m.position.set(t.x, 3.5, t.y);
    if (d < reach && !G.dock && !G.sinking){ const gold = 25 + Math.floor(Math.random()*30), bronze = Math.random() < .35 ? 2 + Math.floor(Math.random()*3) : 0;
      S.gold += gold; S.dug = {...(S.dug || {}), [t.is.name]:S.playSeconds || 0}; sfx('treasure'); stat('treasure'); gain('coin', gold);
      const b = bronze ? putAboard('bronze', bronze) : 0; if (b) gain('bronze', b);
      toast(`Buried treasure on ${t.is.name}: ${gold} drachmae${b ? ` and ${b} bronze` : ''}!`, 3.5); save(); } }
}

let checkT = 0;
export function updateQuests(dt){
  const S = G.S;
  // bottles drift by now and then while you sail
  if (!B.on){ if (!G.sheetOpen && !G.dock && G.v > 30){ S.bottleT = (S.bottleT ?? BOTTLES.first) - dt; if (S.bottleT <= 0){ spawnBottle(); S.bottleT = BOTTLES.every[0] + Math.random()*(BOTTLES.every[1] - BOTTLES.every[0]); } } }
  else {
    B.life -= dt; B.obj.position.set(B.x, waveAt(B.x, B.y, G.t) + 1.5, B.y); B.obj.rotation.y += dt*.4;
    if (Math.hypot(B.x - S.x, B.y - S.y) < 55 + ship().beam/2){ B.on = false; B.obj.visible = false; openBottle(); }
    else if (B.life <= 0){ B.on = false; B.obj.visible = false; }
  }
  // treasure
  const tr = S.treasure, near = tr && Math.hypot(tr.x - S.x, tr.y - S.y);
  chest.visible = !!tr && near < 1400;
  if (chest.visible){
    if (tr.land){ chest.position.set(tr.x, 3.5, tr.y); chest.userData.x.visible = true; } // half buried on the beach; sail up close to dig it out
    else { chest.position.set(tr.x, waveAt(tr.x, tr.y, G.t) + 1, tr.y); chest.rotation.y += dt*.5; chest.userData.x.visible = false; }
    if (near < (tr.land ? 75 + ship().beam*1.5 : 70)){ S.gold += tr.gold; sfx('treasure'); stat('treasure'); toast(`Treasure! +${tr.gold}`, 4); S.treasure = null; S.mapNew = false; chest.visible = false; save(); } }
  updateIsleChests();
  // visits
  checkT += dt; if (checkT < .5) return; checkT = 0;
  for (const r of [...active()]) if (r.t === 'visit'){ const is = ISLANDS.find(i => i.name === r.to); if (is && Math.hypot(is.x - S.x, is.y - S.y) < is.r + 450) finish(r); }
}
// Test / builder tool: a treasure map for a beach close by.
document.addEventListener('treasure', () => { const spot = beachSpot(200, 4500); if (spot){ G.S.treasure = {...spot, land:true, gold:50}; reveal(spot.x, spot.y, REVEAL.map); G.S.mapNew = true; toast('Treasure map!', 3); } });
// Test / builder tool: a bottle right now.
document.addEventListener('bottle', () => { const S = G.S; Object.assign(B, {on:true, x:S.x + Math.cos(S.a)*200, y:S.y + Math.sin(S.a)*200, life:BOTTLES.life}); B.obj.visible = true; });
