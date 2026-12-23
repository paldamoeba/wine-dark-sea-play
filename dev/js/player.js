// The player's boat: sailing, big waves, fishing, wood, salvage, and regrowth of the world.
import {FISH, TUNING, SHORE_FISH, WILDLIFE, COMBAT, WRECK_SIZES, IRON, FORTS} from './config.js?v=08a3c49';
import {SPECS} from './ships.js?v=08a3c49';
import {WORLD, ISLANDS, SPOTS, WRECKS, SHOALS, shoalOn, START, HARBORS, TOWN_PIERS, PIER_LEN, zoneAt, stormDepth, pushOut, shoreDist, landDist, hullAground as hullAgroundW} from './world.js?v=08a3c49';
import {G, ship, holdUsed, sardineRoom, save, gain, lvl, putAboard, room, stat, shipTime, unload} from './state.js?v=08a3c49';
import {W} from './weather.js?v=08a3c49';
import {steering} from './input.js?v=08a3c49';
import {toast, showZone} from './ui.js?v=08a3c49';
import {refreshTrees, spawnWake, ICEBERGS} from './entities.js?v=08a3c49';
import {LAIR_ROCKS} from './lair.js?v=08a3c49';
import {startFish, stopFish} from './fishing.js?v=08a3c49';
import {blessing, rowBoost, rowBurst, hasSail, catchRoll, catchAvg} from './crew.js?v=08a3c49';
import {progress} from './quests.js?v=08a3c49';
import {startSink} from './sinking.js?v=08a3c49';
import {sfx} from './audio.js?v=08a3c49';
import {ARENA} from './arena.js?v=08a3c49';
import {ads, note} from './ads.js?v=08a3c49';

// Hull gone: the boat goes down first (see sinking.js), then you wash up at Kallisto.
export function sink(){
  if (G.sinking) return;
  G.vidAt = 0; stat('sunkMe'); G.sinking = {t:0, side:Math.random() < .5 ? 1 : -1}; sfx('sink'); G.dest = null; G.joy = null; stopFish(); G.act = null;
  startSink(G.S.x, G.S.y, ship().len);
  // P82 (Nicholas): a video brings you back afloat, up to three times each time you put out to sea (not in the arena's games)
  if (revivesLeft() > 0 && !ARENA.on){ G.sinking.ask = true; document.dispatchEvent(new CustomEvent('askrevive', {detail:revivesLeft()})); }
}
export const REVIVES = 3;
export const revivesLeft = () => REVIVES - (G.revives || 0);
export function revive(){ G.vidAt = 0; if (!G.sinking){ note('revive: not sinking'); return; } note('revive: back afloat'); G.sinking = null; G.revives = (G.revives || 0) + 1; G.S.hull = ship().hull; G.burnT = 0; G.v = 0; G.hurt = 0; sfx('blessing'); toast('Back afloat! The pirates sail off', 3); document.dispatchEvent(new Event('revived')); } // P105: full hull, and see combat.js 'revived'
document.addEventListener('docked', () => { G.revives = 0; });
document.addEventListener('revive', () => revive());
document.addEventListener('giveup', () => giveUp());
export function giveUp(){ if (G.sinking) G.sinking.ask = false; }
const SINK_SECONDS = 4.5;
function washUp(){
  const S = G.S, name = ship().name.toLowerCase(); G.sinking = null;
  for (const k in S.cargo) S.cargo[k] = 0; S.bless = 0; S.omen = null; S.hull = Math.round(ship().hull*COMBAT.washUpHull); S.x = START.x; S.y = START.y; S.a = START.a;
  G.v = 0; G.dest = null; G.flash = 0; G.cam = {x:S.x, y:S.y}; ringArmed = false; moorAt(HARBORS[0]); // towed in to the Kallisto pier
  toast('Sunk! Towed home to Kallisto', 4.5); save();
}

// The wind: a ship with a sail goes up to 20% faster with the wind behind it and a little slower sailing into it.
// G.windFill (0 to 1) is how full the sail is, for the sail's shape and the tip.
function windBoost(){
  const S = G.S, sails = SPECS[ship().model].mast || lvl('sail') > 0;
  if (!sails){ G.windFill = 0; return 1; }
  const along = Math.cos(S.a - W.windA), k = W.windK; G.windFill = Math.max(0, along)*k;
  // P65: no message: you hear it. The sail catches the wind with a whoosh of air and the cloth snapping taut.
  if (G.sailFull && G.windFill < .22) G.sailFull = false;
  else if (!G.sailFull && G.windFill > .42 && G.v > 25 && !G.sheetOpen){ G.sailFull = true; if (G.t - (G.sailT ?? -99) > 14){ G.sailT = G.t; sfx('sailfill'); } }
  // P122 ride the storm: a storm wind from behind drives the ship up to 55% faster, so a storm is a choice and not only a danger
  const st = Math.max(0, Math.min(1, ((G.stormK || 0) - .35)/.5)); G.stormRide = st*Math.max(0, along - .35)/.65;
  if (G.stormRide > .5 && G.v > 40 && !S.rideTip && !G.sheetOpen){ S.rideTip = true; toast('The storm wind is behind you: ride it!', 5); }
  return 1 + k*(along > 0 ? (.2 + .35*st)*along : .08*along);
}
// ---- Row! (P56): a 5-second burst of everyone rowing, to catch a ship or ram it at full speed; then a rest ----
export const ROW = {secs:5, cd:14};
export function rowNow(){ if (!hasSail() || G.rowT > 0 || G.rowCd > 0 || G.dock || G.sinking) return false;
  G.rowT = ROW.secs; G.rowCd = ROW.cd; sfx('horn'); if (!G.S.rowTip){ G.S.rowTip = true; toast('Row! Ram at full speed', 4.5); } return true; }
addEventListener('keydown', e => { if (e.key === 'Shift' && !G.sheetOpen && !G.mapOpen) rowNow(); });
function move(dt, sh){
  G.rowT = Math.max(0, (G.rowT || 0) - dt); G.rowCd = Math.max(0, (G.rowCd || 0) - dt);
  G.rowing = !hasSail() || G.rowT > 0; // oars in the water (for the oars' look and the sound)
  const S = G.S, [ix, iy] = steering(S), mag = Math.hypot(ix, iy);
  let target = 0, turn = 0; const heavy = sh.heavy || 2;
  const boost = () => G.settings.dev.speed * (S.bless > 0 ? WILDLIFE.blessSpeed : 1) * rowBoost() * windBoost() * (G.rowT > 0 ? rowBurst() : 1);
  if (!G.sheetOpen && mag > .06){
    const want = Math.atan2(iy, ix), diff = wrap(want - S.a); // P70: wrap() stays right however many times the ship has circled (the old sum broke after about a turn and a half to the right, and the ship stopped answering)
    if (Math.abs(diff) > 2.5 && G.joy){ G.cruise = false; target = 0; if (G.v < sh.speed*.3) turn = Math.sign(diff)*sh.turn; } // P61: pulling the stick back behind the ship brakes (the sail is let go); P70: once she has nearly stopped she comes about (before, a stopped ship with the stick right behind her just sat there)
    else {
      turn = Math.max(-1, Math.min(1, diff*1.4)) * sh.turn;
      // a sharp turn slows the boat down; it picks up speed again once it points the right way
      const ahead = Math.max(0, Math.cos(diff));
      target = sh.speed * mag * (.25 + .75*ahead*ahead) * boost();
      if (hasSail() && G.joy && ahead > .5 && mag > .3) G.cruise = true;
    }
  } else if (G.cruise && hasSail() && !G.sheetOpen && !G.dock){
    // P61: let go and a ship under sail keeps going straight at cruising speed: your thumb is free for Row! or a power
    target = sh.speed * .8 * boost();
  }
  if (G.dock || G.sinking) G.cruise = false;
  // weight: a heavy ship takes a while to swing round and to get going, and glides on a long way when you stop rowing
  G.turnRate = (G.turnRate || 0) + (turn - (G.turnRate || 0)) * Math.min(1, dt*3.2/Math.sqrt(heavy)); S.a += G.turnRate * dt;
  G.v += (target - G.v) * Math.min(1, dt*(target > G.v ? 1.6/heavy : 1.2/Math.sqrt(heavy)));
  let px = Math.cos(S.a)*G.v*dt, py = Math.sin(S.a)*G.v*dt;
  if (zoneAt(S.x, S.y) === 2){ px += Math.sin(G.t*1.7)*TUNING.stormDrift*dt; py += Math.cos(G.t*1.3)*TUNING.stormDrift*dt; }
  S.x += px; S.y += py; if (!G.dock) G.distAcc = (G.distAcc || 0) + Math.hypot(px, py);
  if (G.distAcc > 100){ stat('dist', Math.floor(G.distAcc/100)); G.distAcc %= 100; }
  if (hullAground(S, sh)) G.v *= .6;
  if (!G.dock && pierPush(S, sh.beam*.55)) G.v *= .6;
  for (const b of LAIR_ROCKS){ const dx = S.x - b.x, dy = S.y - b.y, d = Math.hypot(dx, dy) || 1, m = b.r + sh.beam*.6; if (d < m){ S.x = b.x + dx/d*m; S.y = b.y + dy/d*m; G.v *= .6; } } // the rocks of the lair
  for (const b of ICEBERGS){ const dx = S.x - b.x, dy = S.y - b.y, d = Math.hypot(dx, dy) || 1, m = b.r + sh.beam*.6; if (d < m){ S.x = b.x + dx/d*m; S.y = b.y + dy/d*m; G.v *= .6; } } // icebergs are solid
  S.x = Math.max(60, Math.min(WORLD-60, S.x)); S.y = Math.max(60, Math.min(WORLD-60, S.y));
}

function gather(dt, sh){
  const S = G.S, slow = G.v < TUNING.slowSpeed;
  let cur = null;
  if (!slow) G.still = 0;
  if (slow && !G.sheetOpen){
    const sp = SPOTS.find(s => s.stock > 0 && Math.hypot(s.x-S.x, s.y-S.y) < TUNING.fishRange);
    const wr = !sp && WRECKS.find(w => w.stock > 0 && Math.hypot(w.x-S.x, w.y-S.y) < TUNING.wreckRange*Math.max(1, WRECK_SIZES[w.size].scale));
    const mi = !sp && !wr && ISLANDS.find(i => i.mine && i.mine.stock > 0 && Math.hypot(i.mine.x - S.x, i.mine.y - S.y) < sh.beam + 130); // an iron mine
    const is = !sp && !wr && !mi && ISLANDS.find(i => i.stock > 0 && shoreDist(i, S.x, S.y) < sh.beam + TUNING.treeRange);
    const k = S.bless > 0 ? WILDLIFE.blessWork : 1;
    if (sp) cur = {type:'fish', ref:sp, time:sh.fishTime};
    else if (wr) cur = {type:'wreck', ref:wr, time:sh.woodTime*.8*k};
    else if (mi) cur = {type:'mine', ref:mi, time:sh.woodTime*IRON.digTime*k};
    else if (is) cur = {type:'wood', ref:is, time:sh.woodTime*k};
    else {
      // only on a school that is out right now, and only once the boat has settled
      // P145: near any island's shore the crew nets sardines; a glinting school that is out right now doubles each haul
      const sch = SHOALS.find(s => Math.hypot(s.x - S.x, s.y - S.y) < SHORE_FISH.range && shoalOn(s, G.t, SHORE_FISH.period[1], SHORE_FISH.on));
      G.still = (G.still || 0) + dt;
      if ((sch || landDist(S.x, S.y) < SHORE_FISH.near) && G.still > SHORE_FISH.settle) cur = {type:'shore', ref:sch || 'shore', school:!!sch, time:sh.fishTime*SHORE_FISH.timeK*k/(1 + .4*G.stormK)}; // fish bite faster in a storm
    }
  }
  S.netting = !!(cur && cur.type === 'shore'); // P145: closing the game now keeps the crew fishing (fleet.js crewAway)
  if (!cur || cur.type !== 'fish') stopFish();
  if (!cur){ G.act = null; return; }
  // each kind has its own limit: fish in the hold, wood on deck
  if ((cur.type === 'shore' ? sardineRoom() <= 0 : cur.type === 'fish' && holdUsed() > sh.hold - 1 + 1e-6)){ G.act = {full:true}; stopFish(); return; }
  if (!room('wood') && (cur.type === 'wood' || cur.type === 'wreck')){ if (!G.act || !G.act.full) fullTip('wood'); G.act = {full:true}; return; }
  if (cur.type === 'mine' && !room('iron')){ if (!G.act || !G.act.full) fullTip('iron'); G.act = {full:true}; return; }
  if (cur.type === 'fish'){ if (!G.fish || G.fish.ref !== cur.ref) startFish(cur.ref); G.act = null; return; }
  if (!G.act || G.act.ref !== cur.ref) G.act = {...cur, p:0};
  const act = G.act;
  act.p += dt / act.time;
  if (act.p < 1) return;
  act.p = 0;
  const r = act.ref;
  if (act.type === 'shore'){ const n = Math.min(SHORE_FISH.haul*catchRoll()*(act.school ? SHORE_FISH.school : 1), sardineRoom()); S.cargo[SHORE_FISH.kind] = (S.cargo[SHORE_FISH.kind] || 0) + n; progress('catch', SHORE_FISH.kind, n); gain(SHORE_FISH.kind, n);
    if (sardineRoom() <= 0) toast(G.dock ? 'The hold is full' : 'The hold is full. Sell to a fish buyer in your bag, or at a harbor', 4); } // a little fish pops up from the boat instead of a message
  else if (act.type === 'mine'){ const n = putAboard('iron', IRON.perDig); sfx('hammer'); r.mine.stock--; if (n) gain('iron', n); stat('iron', n); }
  else if (act.type === 'wood'){ const n = putAboard('wood', TUNING.woodPerCut); sfx('chop'); r.stock--; refreshTrees(r); gain('wood', n); progress('wood', null, n); }
  else {
    // bigger wrecks give more timber per pull, more coins, and merchant wrecks sometimes an amphora of wine or oil
    const ws = WRECK_SIZES[r.size] || WRECK_SIZES.small, wood = ws.wood;
    const wn = putAboard('wood', wood); r.stock--; progress('salvage', null, wn); gain('wood', wn);
    if (ws.iron && Math.random() < ws.iron[0]){ const b = putAboard('iron', ws.iron[1] + Math.floor(Math.random()*(ws.iron[2] - ws.iron[1] + 1))); if (b){ gain('iron', b); stat('iron', b); } } // iron nails and fittings
    if (ws.bronze && Math.random() < ws.bronze[0]){ const b = putAboard('bronze', ws.bronze[1] + Math.floor(Math.random()*(ws.bronze[2] - ws.bronze[1] + 1))); if (b) gain('bronze', b); } // warships carried bronze fittings
    const [gc, g0, g1] = ws.gold;
    if (Math.random() < gc){ const c = g0 + Math.floor(Math.random()*(g1 - g0 + 1)); S.gold += c; gain('coin', c); }
    if (ws.goods && Math.random() < ws.goods){ const k = Math.random() < .5 ? 'wine' : 'oil'; if (putAboard(k)) gain(k); }
    if (Math.random() < .25){ const l = putAboard('linen', 1 + Math.floor(Math.random()*2)); if (l) gain('linen', l); } // torn sails: linen
    if (!r.stock) toast('The wreck slips under the waves', 2.4);
  }
}

// The first time a kind fills up, say where to take it.
function fullTip(k){ const S = G.S; S.fullTips = S.fullTips || {}; if (S.fullTips[k]) return; S.fullTips[k] = true;
  toast(`${k[0].toUpperCase() + k.slice(1)} full. Unload at a harbor`, 4.5); }

function moveSpot(s){
  const S = G.S;
  for (let k=0;k<30;k++){ const a = Math.random()*6.28, d = 700 + Math.random()*1900, x = S.x + Math.cos(a)*d, y = S.y + Math.sin(a)*d;
    if (x < 300 || y < 300 || x > WORLD - 300 || y > WORLD - 300 || landDist(x, y) < 110 || zoneAt(x, y) > 1 || SPOTS.some(o => o !== s && Math.hypot(o.x - x, o.y - y) < 600)) continue;
    Object.assign(s, {x, y, kind:zoneAt(x, y) === 0 ? 'tuna' : 'swordfish', stock:TUNING.spotStock, regen:0, life:180 + Math.random()*240});
    if (s.g){ s.g.position.x = x; s.g.position.z = y; s.fish.forEach(f => f.userData.kind = s.kind); } return; }
  s.life = 60;
}

function regrow(dt){
  // P51: fishing spots wander. A fished-out spot comes back somewhere new near you; an untouched one moves on after a few minutes.
  for (const s of SPOTS){
    s.life = (s.life ?? 150 + Math.random()*200) - dt;
    const far = Math.hypot(s.x - G.S.x, s.y - G.S.y) > 900;
    if ((!s.stock && (s.regen += dt) > TUNING.spotMove) || (s.life <= 0 && far)){ moveSpot(s); continue; }
    if (s.stock && s.stock < TUNING.spotStock){ s.regen += dt; if (s.regen > TUNING.spotRegen){ s.stock++; s.regen = 0; } }
  }
  for (const i of ISLANDS) if (i.trees && i.stock < i.trees){ i.regen += dt; if (i.regen > TUNING.treeRegen){ i.stock++; i.regen = 0; refreshTrees(i); } }
  for (const i of ISLANDS) if (i.mine && i.mine.stock < IRON.stock && (i.mine.regen += dt) > IRON.regen){ i.mine.regen = 0; i.mine.stock++; } // the miners dig out more ore
  for (const w of WRECKS) if (!w.stock){ w.regen += dt; if (w.regen > TUNING.wreckRespawn){ w.stock = WRECK_SIZES[w.size].stock; w.regen = 0; } }
}

// ---- docking: dockhands pull the ship in alongside the pier, and push it off again when you set sail ----
// G.dock.mode: 'in' (being pulled in), 'moored' (harbor open), 'out' (pushing off).
const ease = t => t < .5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3)/2;
// the short way round, even when angles have wound up past a full turn (JS % keeps the sign, so wrap it properly)
const wrap = d => d - Math.PI*2*Math.floor((d + Math.PI)/(Math.PI*2));
const turnTo = (a, b, k) => a + wrap(b - a)*k;
// Either side of the pier: the side the ship is on.
function berth(sh, P){
  const S = G.S, nx = -P.dy, ny = P.dx, along = Math.max(sh.len/2 - 10, Math.min(PIER_LEN*.55, PIER_LEN + 40 - sh.len/2));
  const px = P.x + P.dx*along, py = P.y + P.dy*along;
  const side = (S.x - px)*nx + (S.y - py)*ny >= 0 ? 1 : -1, off = 4 + (P.w || 18)/2 + sh.beam/2 + (SPECS[sh.model].oarCount > 1 ? 40 : 0); // oars stay clear of the pier
  // P92 (Nicholas: sometimes she didn't turn round): the dockhands always bring her in bow out to sea, turning her as they pull
  const pa = Math.atan2(P.dy, P.dx), a = S.a + wrap(pa - S.a);
  return {x:px + nx*side*off, y:py + ny*side*off, a, side, along};
}
// P90 (a tester: an invisible wall on some shores, and other times the ship went into the land): the hull is long and thin, so test
// five points along it (bow to stern) instead of one wide circle at the middle. Each keeps half the beam from the beach line
// (a little less at the pointed ends); the ship slides along the shore by however much the worst point went in.
const hullAground = (S, sh) => hullAgroundW(S, sh.len, sh.beam); // (world.js; the enemies use it too since P99)
// Piers are solid: the ship slides along them instead of sailing through.
function pierPush(S, rad){ let hit = false;
  for (const P of [...HARBORS.map(h => h.pier), ...TOWN_PIERS]){ const nx = -P.dy, ny = P.dx, rx = S.x - P.x, ry = S.y - P.y, t = rx*P.dx + ry*P.dy, s = rx*nx + ry*ny, w = (P.w || 18)/2 + rad;
    if (t < -5 || t > PIER_LEN + 6 || Math.abs(s) > w) continue;
    const side = s < 0 ? -1 : 1; S.x += nx*(side*w - s); S.y += ny*(side*w - s); hit = true; }
  return hit;
}
// How far the ship is from a pier (anywhere along it, plus a little past the end).
function pierDist(P, x, y){
  const L = PIER_LEN + 30, t = Math.max(0, Math.min(L, (x - P.x)*P.dx + (y - P.y)*P.dy));
  return Math.hypot(x - P.x - P.dx*t, y - P.y - P.dy*t);
}
// e.detail = the harbor
document.addEventListener('dock', e => {
  const S = G.S, h = e.detail || HARBORS[0], b = berth(ship(), h.pier);
  G.dest = null; G.joy = null; stopFish(); G.act = null;
  G.dock = {mode:'in', t:0, dur:2.8, x0:S.x, y0:S.y, a0:S.a, h, ...b}; sfx('bell'); setTimeout(() => sfx('dock'), 2200);
});
document.addEventListener('undock', () => {
  const d = G.dock; if (!d) return;
  // leave in a straight line, no turning: bow out to sea = straight ahead; bow toward the shore = back straight out astern
  const P = d.h.pier, out = Math.cos(d.a)*P.dx + Math.sin(d.a)*P.dy >= 0 ? 1 : -1, L = 150 + ship().len*.6;
  d.back = out < 0;
  Object.assign(d, {mode:'out', t:0, dur:2.6, x0:d.x, y0:d.y, a0:d.a, x1:d.x + Math.cos(d.a)*L*out, y1:d.y + Math.sin(d.a)*L*out});
});
function docking(dt){
  const S = G.S, d = G.dock, px = S.x, py = S.y; G.turnRate = 0;
  // P88 (Nicholas): while the harbor menu covers the screen, the dockhands turn her round so she leaves bow first, out to sea
  if (d.mode === 'moored'){ const P = d.h.pier, out = d.a + wrap(Math.atan2(P.dy, P.dx) - d.a), off = out - d.a; // (any berth still facing in turns round)
    if (Math.abs(off) > 1e-3) d.a = G.sheetOpen ? out : d.a + Math.sign(off)*Math.min(Math.abs(off), dt*1.6); }
  if (d.mode === 'moored'){ S.x = d.x; S.y = d.y; S.a = d.a; G.v = 0; return; }
  d.t += dt/d.dur; const k = ease(Math.min(1, d.t));
  if (d.mode === 'in'){ S.x = d.x0 + (d.x - d.x0)*k; S.y = d.y0 + (d.y - d.y0)*k; S.a = turnTo(d.a0, d.a, Math.min(1, k*1.4)); }
  else { S.x = d.x0 + (d.x1 - d.x0)*k; S.y = d.y0 + (d.y1 - d.y0)*k; S.a = d.a0; }
  G.v = Math.hypot(S.x - px, S.y - py)/Math.max(dt, 1e-3);
  if (d.t >= 1){
    if (d.mode === 'in'){ d.mode = 'moored'; document.dispatchEvent(new Event('docked')); }
    else { G.dock = null; G.v = d.back ? 0 : ship().speed*.25; }
  }
}

// P50: every harbor has a glowing ring in the water just past the end of its pier. Sail into it and the dockhands bring you in.
// It only works again once you've sailed out of it (so leaving the harbor doesn't pull you straight back in).
// P65: the chart's video button: home at once
// P140: fast travel between your cities (Kallisto included)
document.addEventListener('fastto', ev => { if (G.sinking || !ev.detail) return; stopFish(); G.act = null; G.cruise = false; G.rowT = 0; moorAt(ev.detail); G.curZone = zoneAt(G.S.x, G.S.y); unload(); save(); });
document.addEventListener('fasthome', () => { if (G.sinking) return; stopFish(); G.act = null; G.cruise = false; G.rowT = 0; moorAt(HARBORS[0]); G.curZone = zoneAt(G.S.x, G.S.y); unload(); save(); });
// P104 (Nicholas): Settings, "Stuck?": the ship hops to clear water close to where she is, facing away from the land.
// A sinking ship goes down as usual and is towed home (a revive is the video's job).
document.addEventListener('respawn', () => {
  const S = G.S, sh = ship(); if (ARENA.on){ toast('Not during the games', 2.5); return; } if (G.sinking){ G.sinking.ask = false; G.sinking.t = Math.max(G.sinking.t, SINK_SECONDS); return; }
  const clear = (x, y) => x > 200 && y > 200 && x < WORLD - 200 && y < WORLD - 200 && landDist(x, y) > sh.beam + 70
    && ![...LAIR_ROCKS, ...ICEBERGS].some(b => Math.hypot(x - b.x, y - b.y) < b.r + sh.beam + 30)
    && ![...HARBORS.map(h => h.pier), ...TOWN_PIERS].some(P => pierDist(P, x, y) < sh.beam + 40);
  let spot = null;
  for (let r = 0; r <= 1500 && !spot; r += 50) for (let k = 0, n = Math.max(1, Math.round(r/25)); k < n; k++){ const a = k/n*Math.PI*2 + r*.01, x = S.x + Math.cos(a)*r, y = S.y + Math.sin(a)*r; if (clear(x, y)){ spot = {x, y}; break; } }
  if (!spot) spot = {x:START.x, y:START.y};
  const e = 40, gx = landDist(spot.x + e, spot.y) - landDist(spot.x - e, spot.y), gy = landDist(spot.x, spot.y + e) - landDist(spot.x, spot.y - e);
  stopFish(); G.act = null; G.dock = null; G.cruise = false; G.rowT = 0; G.v = 0; G.turnRate = 0; G.dest = null; G.joy = null;
  Object.assign(S, {x:spot.x, y:spot.y, a:Math.hypot(gx, gy) > 1e-6 ? Math.atan2(gy, gx) : S.a}); G.cam = {x:spot.x, y:spot.y};
  ringArmed = false; G.curZone = zoneAt(S.x, S.y); toast('Back on open water', 2.5); save();
});
export const RING_R = 70;
export const harborRing = h => ({x:h.pier.x + h.pier.dx*(PIER_LEN + 75), y:h.pier.y + h.pier.dy*(PIER_LEN + 75)});
let ringArmed = false, started = false;
// Tied up at harbor h right away (no sailing in): when the game starts near a harbor, and after you're towed home.
export function moorAt(h){ G.revives = 0; const b = berth(ship(), h.pier); Object.assign(G.S, {x:b.x, y:b.y, a:b.a}); G.v = 0; G.dest = null; G.joy = null;
  G.dock = {mode:'moored', t:1, dur:1, x0:b.x, y0:b.y, a0:b.a, h, ...b}; G.cam = {x:b.x, y:b.y}; }
function harborRings(){
  const S = G.S; let near = Infinity, hit = null;
  for (const h of HARBORS){ const r = harborRing(h), d = Math.hypot(S.x - r.x, S.y - r.y); if (d < near){ near = d; hit = h; } }
  if (near > RING_R + 50){ ringArmed = true; return; }
  if (near > RING_R || !ringArmed || G.sheetOpen) return;
  ringArmed = false;
  const banned = hit.is.city && (G.hunted || {})[hit.is.city];
  if (banned){ toast('They won\'t let you dock', 3); return; }
  document.dispatchEvent(new CustomEvent('dock', {detail:hit}));
}

// Returns null (harbors are entered through their rings now, see harborRings()).
const camOff = {x:0, y:0};
export function updatePlayer(dt){
  const S = G.S, sh = ship();
  // coming back to the game at a harbor (inside or by its ring): start tied up at the pier, not out on the water
  if (!started){ started = true; if (S.hull <= 0) washUp(); /* P131 (Nicholas said yes): the game was closed while she was going down: towed home, as if she had sunk */
    const h = S.hull <= 0 ? null : HARBORS.find(h => { const r = harborRing(h); return Math.hypot(S.x - r.x, S.y - r.y) < RING_R + 120; }); if (h) moorAt(h); }
  G.t += dt;
  if (!G.sheetOpen){ S.playSeconds = (S.playSeconds || 0) + dt; shipTime(dt); }
  if (S.bless > 0) S.bless = Math.max(0, S.bless - dt);
  // P82: while you choose (video or towed home) she lists over but stays up
  // P106 (Nicholas, twice: after the revive video the ship stayed half sunk for good): whatever the ad side does, once the video is
  // over and the game is on screen, decide here: a reward was paid since the video started = back afloat, otherwise towed home.
  if (G.sinking && G.sinking.ask && G.vidAt && !document.hidden && Date.now() - G.vidAt > 3000 && (!ads.busy || (ads.paidAt >= G.vidAt && Date.now() - ads.paidAt > 6000))){ // paid but the ad side never finished: 6 s later is enough
    const paid = ads.paidAt >= G.vidAt; note('safety net: ' + (paid ? 'revive' : 'tow home')); G.vidAt = 0; if (paid) revive(); else giveUp(); }
  if (G.sinking){ G.sinking.t = G.sinking.ask ? Math.min(G.sinking.t + dt, 1.5) : G.sinking.t + dt; G.v *= Math.exp(-dt*2); if (G.sinking.t > SINK_SECONDS) washUp(); return null; }
  if (G.dock){ G.nearPier = null; docking(dt); const k = Math.min(1, dt*3.5); G.cam.x += (S.x - G.cam.x)*k; G.cam.y += (S.y - G.cam.y)*k; spawnWake(); return null; }
  move(dt, sh);
  const z = zoneAt(S.x, S.y), depth = z === 2 ? stormDepth(S.x, S.y) : 0;
  if (z !== G.curZone){ if (G.curZone !== -1) showZone(z); G.curZone = z; }
  // big waves in the Open Sea, and storms anywhere outside the Shallows, wear down small hulls
  const storm = G.stormK > .5 ? G.stormK : 0, waves = z === 2 ? Math.min(3, 1 + depth/1500) + storm : z === 1 ? storm*.5 : 0;
  if (waves > 0 && sh.storm > 0){
    S.hull -= sh.storm * waves * (blessing().wave || 1) * dt;
    if (z === 1 && !S.stormTip){ S.stormTip = true; toast('The storm hurts your hull', 5); }
    if (z === 2 && !S.waveTip){ S.waveTip = true; toast('Big waves hurt small hulls', 5); }
    if (S.hull <= 0){ sink(); return null; }
  }
  gather(dt, sh);
  regrow(dt);
  spawnWake();
  // P114: in a fortress fight the view leans toward the fortress (up to FORTS.lean of the way, FORTS.leanMax at most), so a
  // fortress standing well inland is on screen while you fight it from the water. It eases in and out.
  { const fc = G.fortCam && G.t - G.fortCam.t < .6 ? G.fortCam : null, kk = Math.min(1, dt*1.2); let ox = 0, oy = 0;
    if (fc){ const dx = fc.x - S.x, dy = fc.y - S.y, d = Math.hypot(dx, dy) || 1, m = Math.min(d*FORTS.lean, FORTS.leanMax)*fc.lean; ox = dx/d*m; oy = dy/d*m; }
    camOff.x += (ox - camOff.x)*kk; camOff.y += (oy - camOff.y)*kk; }
  const k = Math.min(1, dt*3.5); G.cam.x += (S.x + camOff.x - G.cam.x)*k; G.cam.y += (S.y + camOff.y - G.cam.y)*k;
  // dockhands come out on the pier as you sail up, before you ask to dock
  G.nearPier = HARBORS.find(h => pierDist(h.pier, S.x, S.y) < TUNING.dockRange*3) || null;
  // P55: back to the button (Nicholas preferred it): near a pier and slow, the "Enter harbor" button shows
  if (G.v >= TUNING.slowSpeed*2 || G.sheetOpen) return null;
  return HARBORS.find(h => pierDist(h.pier, S.x, S.y) < TUNING.dockRange) || null;
}
// P145: close the game while your crew nets sardines by an island and they keep at it for up to 8 hours, paid in drachmae:
// SHORE_FISH.away of what the catch would fetch at Kallisto (no schools, no blessing). The drachmae go straight to you.
export const crewAwayRate = () => Math.round(3600/(ship().fishTime*SHORE_FISH.timeK)*SHORE_FISH.haul*catchAvg()*FISH.sardine.price*SHORE_FISH.away);
export function crewAway(){
  const S = G.S, away = Math.min(SHORE_FISH.awayMax, Date.now()/1000 - (S.lastSeen || Infinity)); if (!S.netting || !(away > 60)) return 0;
  const pay = Math.floor(crewAwayRate()*away/3600); S.gold += pay; return pay;
}
