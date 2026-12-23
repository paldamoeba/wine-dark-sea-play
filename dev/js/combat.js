// Ships at sea (raiders, merchants, navy patrols), arrows, the volley and raid buttons, and loot from sunk ships.
// Crews shoot by themselves when in range. P65: the Shallows are safer, not safe: only small raiders sail there, and there are no big waves.
// The witness rule: shooting a merchant or navy ship is a crime only if a navy ship sees it. Witnesses chase you until they lose you. No wanted level.
import {COMBAT, ENEMIES, WITNESS, ISLES, RAM, FORTS, FREEPORT, TUNING, BOSS, FIRE_ARROWS, CAMPS, PIRATE_PLANS, SHIPS, ABILITIES, CAPTAIN, PLANS, FORT_LV, SHIP_LV, REVEAL, NAMED, FILL, LAIR_NEED} from './config.js?v=08a3c49';
import {WORLD, RAIDERS, TRAFFIC, ISLANDS, CITIES, HOME, HARBORS, TOWN_PIERS, PIER_LEN, rival, zoneAt, waveAt, seaPose, pushOut, landDist, siteFor, hullAground} from './world.js?v=08a3c49';
import {G, ship, holdUsed, save, gain, lvl, putAboard, room, rank, isExplored, reveal, stat, shipDeed} from './state.js?v=08a3c49';
import {scene, screenToSea, setLair} from './scene.js?v=08a3c49';
import {wreckModel} from './models.js?v=08a3c49';
import {buildShip, animateShip, mesh, SPECS} from './ships.js?v=08a3c49';
import {mergeStatic, freeModel} from './merge.js?v=08a3c49';
import {LAIR, LAIR_ROCKS, updateLair} from './lair.js?v=08a3c49';
import {award} from './trophies.js?v=08a3c49';
import {makeFire, updateFire, burn} from './fire.js?v=08a3c49';
import {blessing, fighters, hasSail} from './crew.js?v=08a3c49';
import {progress, goal} from './quests.js?v=08a3c49';
import {arrowK, ramDmg, powerCd, powerFlight, powerR, powerSeek, showerK, fireSecs} from './upgrades.js?v=08a3c49';
import {rollColor, unlockColor, colorName} from './colors.js?v=08a3c49';
import {toast, popLater} from './ui.js?v=08a3c49';
import {sink, rowNow, ROW} from './player.js?v=08a3c49';
import {sinkPose, startSink, updateSinking} from './sinking.js?v=08a3c49';
import {TOD} from './daynight.js?v=08a3c49';
import {buildFortress, buildCamp, FORT_GUNS} from './monuments.js?v=08a3c49';
import {sfx} from './audio.js?v=08a3c49';
import {myLevel} from './levels.js?v=08a3c49';
import {isHeld, hold, revealArea, ownerOf, neighbours, leaderDown} from './war.js?v=08a3c49';
import {WAR3, LEADERS} from './config.js?v=08a3c49';

const T = window.THREE;
const $ = id => document.getElementById(id);

// Sit a ship on the waves: height, pitch and roll from the water under it.
export function placeOnWaves(obj, x, y, a, len, t, sinkY = 0, roll0 = 0, pitch0 = 0){
  const p = seaPose(x, y, a, len, t, obj.userData.sea || (obj.userData.sea = {})); // P89: big ships carry their weight on the waves
  obj.position.set(x, p.h + len*.05 - sinkY, y);
  obj.rotation.order = 'YXZ'; obj.rotation.y = -a; obj.rotation.z = p.pitch + pitch0; obj.rotation.x = p.roll + roll0;
}

// ---- ships ----
// Every ship at sea is in `enemies`, whatever its side. Merchants start part way along their route.
function makeEnemy(r0){
  const r = r0.kind === 'navy' ? {...r0, kind:r0.isle.city} : r0; // a navy patrol belongs to whoever holds its island
  const e = {...r, city:r.kind === 'merchant' ? r.isle.city : ENEMIES[r.kind].city || null, spec:ENEMIES[r.kind], x:r.home.x, y:r.home.y, a:Math.random()*6.28, v:0, hull:ENEMIES[r.kind].hull, cool:Math.random()*2,
    mode:'patrol', pa:Math.random()*6.28, dead:false, sinkY:0, respawn:0, obj:null, leg:1, wait:0, angry:false, attacked:false, foe:null, lost:0, calm:0,
    lane:(Math.random()*2 - 1)*120, spd:.88 + Math.random()*.24, orbit:Math.random() < .5 ? 1 : -1, ring:170 + Math.random()*130, tacT:0};
  if (r.route && r.kind === 'merchant'){ const k = Math.random(), [p, q] = r.route; e.x = p.x + (q.x - p.x)*k; e.y = p.y + (q.y - p.y)*k; pushOut(e, 100); }
  if (side(e) === 'navy' && !e.guard && !e.roam) e.isle.patrol = e;
  if (e.roam){ e.x += e.wing*70; e.y += e.wing*50; e.home = {x:e.x, y:e.y}; }
  return e;
}
export const enemies = [...RAIDERS, ...TRAFFIC].map(makeEnemy);
for (const e of enemies) if (e.roam && e.wing) e.lead = enemies.find(o => o.roam && o.squad === e.squad && !o.wing); // P107: the squad keeps formation behind its leader

// ---- forts: a stepped stone fortress on the shore of every city island (not the capitals), and two pirate forts ----
// Each one has archers on the walls, catapults on two bastions that throw stones far out to sea, and guard ships.
// You can only take an island once its fort has fallen and its guards are sunk (see "taking islands" below).
const fortName = o => o === 'pirate' ? 'Pirate fortress' : `${o === 'athens' ? 'Athenian' : 'Spartan'} fortress`;
const fortSpec = (owner, lv = 2) => ({name:fortName(owner), side:'fort', city:owner === 'pirate' ? null : owner, hull:FORT_LV[lv].hull, fighters:FORT_LV[lv].fighters, lv, gold:FORT_LV[lv].gold,
  dmg:FORT_LV[lv].dmg, sight:FORTS.range, wood:FORT_LV[lv].wood, bronze:FORT_LV[lv].bronze, iron:FORT_LV[lv].iron, linen:FORT_LV[lv].linen, len:200, beam:200, speed:0, turn:0});
// P68: the site comes from world.js (on land, on the high ground). Standing inland, a fortress still fights the same: `reach` is how much further back it stands
// than the old shoreline ones, and every range to it counts from there.
const siteFields = t => ({x:t.x, y:t.y, a:t.a, sea:t.sea, shore:t.shore, site:t, baseY:t.ground, reach:Math.max(0, t.depth - 60)});
// P64: a fortress's level comes from how far out it stands (the nearest third level 1, the farthest level 3); Thasos is level 3, Kos level 2
// P82 (Nicholas): a fortress has four towers, each with its own health. While any of them stands, every hit lands on the tower nearest
// to it, so you choose which one to bring down by where you attack from. Each tower that falls takes its archers with it, and the two
// catapult towers stop throwing. Once all four are down, the walls themselves take the hits.
const TOWER_SHARE = .2; // each tower has a fifth of the fortress's hull
function resetTowers(f){ const m = Math.round(f.spec.hull*TOWER_SHARE); f.towers = FORT_GUNS.map((_, i) => ({...(f.towers || [])[i], hp:m, max:m})); f.towers.forEach(t => { if (t.fire) t.fire.userData.k = 0; }); }
export function towerPos(f, i){ const [lx, lz] = FORT_GUNS[i], ca = Math.cos(f.a), sa = Math.sin(f.a), s = f.site ? f.site.s : 1; return {x:f.x + (lx*ca - lz*sa)*s, y:f.y + (lx*sa + lz*ca)*s}; }
export const towersUp = f => f.towers ? f.towers.filter(t => t.hp > 0).length : 0;
// A hit on fortress f at x, y: a standing tower takes it if there is one (returns true)
function soak(f, n, x = G.S.x, y = G.S.y){
  if (!f.towers || f.camp || f.dead || !towersUp(f)) return false;
  let bi = -1, bd = 1e9; f.towers.forEach((t, i) => { if (t.hp <= 0) return; const p = towerPos(f, i), d = Math.hypot(p.x - x, p.y - y); if (d < bd){ bd = d; bi = i; } });
  const t = f.towers[bi]; t.hp -= n; t.hitT = .3; f.quiet = 0;
  if (t.hp <= 0){ t.hp = 0; const p = towerPos(f, bi); sfx('crash', p); puff(p.x, p.y, false, 10); G.shake = Math.min(1, (G.shake || 0) + .5);
    if (!G.S.towerTip){ G.S.towerTip = true; toast(bi < 2 ? 'Tower down: one catapult less' : 'Tower down: fewer archers', 3.5); } }
  return true;
}
// P82 (Nicholas): at a bandit camp the bandits fall one by one as you shoot it up, and fewer of them shoot back
export const campLeft = e => e.dead ? 0 : Math.ceil(e.spec.fighters*Math.max(0, e.hull)/e.spec.hull);
function campBandits(e){ const a = e.obj.userData.archers, up = e.dead ? 0 : Math.ceil(a.length*Math.max(0, e.hull)/e.spec.hull);
  a.forEach((p, i) => { const on = i < up; if (p.visible && !on && e.real){ const w = p.getWorldPosition(new T.Vector3()); puff(w.x, w.z, false, 4); sfx('thud', e); } p.visible = on; }); }
const FORT_ISLES = ISLANDS.filter(is => !FORTS.pirates.includes(is.name) && is.side0 && !is.capital) /* P138: levels count from the v1.0 split (is.side0), so no fortress changes level when an island changes sides */.sort((a, b) => Math.hypot(a.x - HOME.x, a.y - HOME.y) - Math.hypot(b.x - HOME.x, b.y - HOME.y));
const fortLv = is => is.name === 'Thasos' ? 3 : is.name === 'Kos' ? 1 : 1 + Math.min(2, Math.floor(FORT_ISLES.indexOf(is)/Math.max(1, FORT_ISLES.length/3)));
for (const is of ISLANDS){
  const owner = FORTS.pirates.includes(is.name) || is.pirate ? 'pirate' : is.city && !is.capital ? is.city : null; if (!owner) continue; /* P138: is.pirate = config SIDES moved it to the pirates */
  const site = is.site || siteFor(is, false); if (!site) continue;
  const lv = fortLv(is), spec = fortSpec(owner, lv);
  const f = {kind:'fort', fort:true, owner, tier:lv, isle:is, spec, city:spec.city, ...siteFields(site), home:{x:site.x, y:site.y}, v:0, hull:spec.hull, cool:2, stoneT:[2, 4.5],
    mode:'patrol', dead:false, sinkY:0, respawn:0, obj:null, angry:false, attacked:false, lost:0, calm:0, quiet:0, guards:[]};
  f.farK = is.name === 'Thasos' ? FORTS.thasos.k : FORTS.farK[lv] || 1; spec.sight = FORTS.range*f.farK; /* P114: longer ranges by level */
  resetTowers(f); enemies.push(f); is.fort = f;
  // P67: the guards ring the water in front of the fortress, close enough to see from it. Stronger fortresses have more of them.
  const far = lv === 3 && (is.name === 'Thasos' || FORT_ISLES.indexOf(is) >= FORT_ISLES.length - 2), n = far ? FORT_LV[lv].most : FORT_LV[lv].guards;
  for (let g=0; g<n; g++){ const a0 = site.a - 1.3 + g/n*Math.PI*2, rr = 230 + (g % 3)*120, p = {x:site.sea.x + Math.cos(a0)*rr, y:site.sea.y + Math.sin(a0)*rr}; pushOut(p, 180);
    const dir = g % 2 ? -1 : 1, route = [0, 1, 2, 3, 4].map(k => { const a = a0 + dir*k*Math.PI*2/5, q = {x:site.sea.x + Math.cos(a)*rr, y:site.sea.y + Math.sin(a)*rr}; pushOut(q, 180); return q; });
    const kind = owner === 'pirate' ? (lv === 3 ? (g < 2 ? 'pirateQ' : g < 5 ? 'galley' : 'skiff') : g < lv ? 'galley' : 'skiff') : owner + (lv === 3 && g < 2 ? 'Q' : ''), kindH = far && g === 0 ? kind.replace(/Q$/, 'H') : kind; // only the first two are quinqueremes; P124: at the three farthest a hexeres leads them
    const e = makeEnemy({kind:kindH, home:p, guard:true, isle:is, route}); enemies.push(e); f.guards.push(e); }
}
// ---- bandit camps (P49): a palisade on the wild islands near Kallisto, with a few archers and one mothership guarding it ----
// Bandits fight in the Shallows too (everything else leaves you alone there). A burnt camp stays burnt; some hold ship plans.
const campSpec = c => ({name:`${c.isle} bandit camp`, side:'fort', city:null, hull:c.hull, fighters:c.fighters, dmg:c.dmg, sight:c.sight, gold:c.gold, wood:c.wood, bronze:c.bronze, iron:c.iron || 0, linen:c.linen || 0, len:160, beam:160, speed:0, turn:0});
for (const c of CAMPS){
  const is = ISLANDS.find(i => i.name === c.isle); if (!is || is.fort) continue;
  const site = is.site || siteFor(is, true); if (!site) continue;
  const spec = campSpec(c);
  const f = {kind:'fort', fort:true, owner:'bandit', camp:c, bandit:true, isle:is, spec, city:null, ...siteFields(site), home:{x:site.x, y:site.y}, v:0, hull:spec.hull, cool:2, stoneT:[],
    mode:'patrol', dead:false, sinkY:0, respawn:0, obj:null, angry:false, attacked:false, lost:0, calm:0, quiet:0, guards:[]};
  enemies.push(f); is.fort = f; is.camp = f;
  // P67: bigger camps have more than the one mothership
  for (let i=0; i<(c.ships || 1); i++){ const R = 200 + i*90, route = [0, 1, 2, 3].map(k => { const a = site.a + i*2.1 + (i % 2 ? -1 : 1)*k*Math.PI/2, q = {x:site.sea.x + Math.cos(a)*R, y:site.sea.y + Math.sin(a)*R}; pushOut(q, 120); return q; });
    const kind = i ? (c.lv >= 3 ? 'skiff' : 'dinghy') : c.mother, hull = i ? Math.round(c.motherHull*.45) : c.motherHull;
    const m = makeEnemy({kind, home:{...route[0]}, guard:true, isle:is, route});
    Object.assign(m, {bandit:true, mother:true, hull, spec:{...ENEMIES[kind], name:i ? 'Bandit boat' : 'Bandit mothership', hull, dmg:i ? ENEMIES[kind].dmg : c.motherDmg || ENEMIES[kind].dmg, leash:900}}); enemies.push(m); f.guards.push(m); }
}
// Burnt camps stay down (their mothership too), from the save.
// P139: S.camps now lists every camp you have ever cleared (for the chart's check mark); only a camp without `back` stays down
const campDone = is => (G.S.camps || []).includes(is.name) && !(CAMPS.find(c => c.isle === is.name) || {}).back;
function burnCamp(f){ f.dead = true; f.respawn = 1e9; f.sinkT = 99; for (const g of f.guards) if (g.dead) g.respawn = 1e9; }
for (const e of enemies) if (e.camp && campDone(e.isle)){ burnCamp(e); e.guards.forEach(g => { g.dead = true; g.respawn = 1e9; }); }
// The camp's goal marker and the plans it holds, for the chart and the shipyard.
export const camps = () => enemies.filter(e => e.camp);
// P71: named pirates: mini bosses who sail near one island and hold ship plans. They keep to their waters and stay sunk once you have their piece.
for (const n of NAMED){ const is = ISLANDS.find(i => i.name === n.near); if (!is) continue;
  let best = 0, ba = 0; for (let a = 0; a < 6.28; a += .4){ const d = landDist(is.x + Math.cos(a)*(is.r + 520), is.y + Math.sin(a)*(is.r + 520)); if (d > best){ best = d; ba = a; } }
  const c = {x:is.x + Math.cos(ba)*(is.r + 520), y:is.y + Math.sin(ba)*(is.r + 520)}, route = [0, 1, 2, 3, 4].map(k => { const q = {x:c.x + Math.cos(k*1.257)*320, y:c.y + Math.sin(k*1.257)*320}; pushOut(q, 180); return q; });
  const e = makeEnemy({kind:n.kind, home:{...c}, guard:true, isle:is, route, look:{paint:n.paint, sail:n.sail, flag:'none'}});
  e.named = n; e.bandit = true; e.guards = []; e.spec = {...ENEMIES[n.kind], name:n.name, hull:n.hull, fighters:n.fighters, dmg:n.dmg, gold:n.gold, leash:1000, sight:Math.max(ENEMIES[n.kind].sight || 500, 520)}; e.hull = n.hull;
  enemies.push(e);
  if ((G.S.pieceFrom || []).includes('ship:' + n.name)){ e.dead = true; e.respawn = 1e9; e.sinkT = 99; }
}

function buildFort(e){
  if (e.camp){ const g = buildCamp(); g.rotation.y = -e.a; g.scale.setScalar(e.site.k || e.site.s); /* bigger camps for higher levels, smaller on a tiny island */ return g; }
  const g = buildFortress(e.owner, e.owner === 'pirate' ? '#231d1d' : e.owner === 'you' ? '#d48a2a' : CITIES[e.owner].color, e.site);
  g.rotation.y = -e.a; return g;
}
function side(e){ return e.spec.side; }
const cityName = c => CITIES[c] ? CITIES[c].name : '';
const adj = c => c === 'athens' ? 'Athenian' : 'Spartan';
// Every ship gets its own look: merchants in many paints and sails (some on a smaller round trader), pirates in dark
// colors, navies in their city's colors. Picked once per ship so it keeps its look.
const pick = (list, e, salt) => list[Math.abs(Math.floor(Math.sin((e.home.x + salt)*12.9898 + e.home.y*78.233)*43758.5453)) % list.length];
function lookOf(e){
  if (e.look) return e.look;
  const sd = side(e);
  if (sd === 'merchant'){ e.model = e.kind === 'trader' ? 'trader' : pick(['merchant', 'merchant', 'trader'], e, 1);
    return e.look = {flag:e.city || 'hermes', paint:pick(['white', 'oak', 'gold', 'green', 'aegean', 'white'], e, 2), sail:pick(['plain', 'ochre', 'sea', 'purple', 'bwr', 'plain'], e, 3)}; }
  if (sd === 'pirate') return e.look = {...(e.spec.look || {}), paint:pick(['raider', 'raider', 'black', 'oak'], e, 4), sail:pick(['blood', 'blood', 'purple', 'plain'], e, 5)};
  return e.spec.look || {};
}
// P64: ship levels. Ships further out (and the guards of stronger fortresses) are a level or two higher: bigger sails,
// a bigger ram (wood, bronze, gold) on navy ships, fuller crews, tougher hulls and harder hits, and richer loot.
const lvAt = p => { const d = Math.hypot(p.x - HOME.x, p.y - HOME.y); return d < SHIP_LV.near ? 0 : d < SHIP_LV.far ? 1 : 2; };
function levelLook(e){
  if (e.leader) return {sailLv:Math.min(SPECS[e.spec.model].sailMax || 0, 15), ram:12}; // P143
  if (e.named){ const s = SPECS[e.spec.model]; return {sailLv:Math.min(s.sailMax || 0, 8)}; }
  if (e.fort || e.ally || e.boss || e.arena || e.mother || side(e) === 'merchant') return {};
  if (e.lvl == null) e.lvl = e.guard && e.isle && e.isle.fort && e.isle.fort.tier ? e.isle.fort.tier - 1 : lvAt(e.home || e);
  const L = e.lvl, base = ENEMIES[e.kind];
  if (base && e.spec._lv !== L){ const f = Math.min(1, e.hull/(e.spec.hull || 1));
    e.spec = {...e.spec, _lv:L, hull:Math.round(base.hull*SHIP_LV.hull[L]), dmg:base.dmg*SHIP_LV.dmg[L], gold:base.gold.map(g => Math.round(g*SHIP_LV.gold[L]))}; e.hull = e.spec.hull*f; }
  const s = SPECS[e.model || e.spec.model]; if (!s) return {};
  const full = (s.oarRows && s.oarCount > 1 ? 2*s.oarCount : 0) + (s.crew || []).reduce((a, c) => a + c[1], 0);
  const out = {sailLv:Math.min(s.sailMax || 0, SHIP_LV.sail[L]), men:Math.max(1, Math.round(full*SHIP_LV.crew[L]))};
  if (s.ram && !s.raider) out.ram = SHIP_LV.ram[L]; // the pirates keep their boar's head
  return out;
}
// P74: the Aegean holds 130 ships and forts, and only the ones near you exist as 3D models. The rest are an empty stand-in that sails and thinks the same.
// This is what makes the game load fast and run smoothly: most of the world's thousands of parts are never made, and models far behind you are freed.
const standIn = () => { const g = new T.Group(); g.userData = {oars:[], flags:[], sails:[], crew:[], torches:[], standIn:true}; return g; };
const alwaysReal = e => e.boss || e.temp || e.ally || e.arena;
const NEAR_BUILD = () => Math.max(2600, scene.fog.far + 800);
function buildEnemy(e, real = e.real || alwaysReal(e)){ const old = e.obj;
  if (!e.fire){ e.fire = e.camp ? makeFire(110, 70, 20) : e.fort ? makeFire(140, 120, 90) : makeFire(e.spec.len, e.spec.beam, SPECS[e.spec.model].H*.9);
    if (e.camp) e.fire.position.x = -40; } // P92: a camp burns on its cabin roofs, not up in the air where a fortress's walls would be
  if (!real) e.obj = standIn();
  else if (e.fort) e.obj = buildFort(e);
  else e.obj = buildShip(e.model || e.spec.model, {...lookOf(e), ...levelLook(e)}, G.settings.dev.crew);
  if (real) mergeStatic(e.obj);
  e.real = real; e.obj.add(e.fire);
  if (e.towers) e.towers.forEach((t, i) => { if (!t.fire) t.fire = makeFire(26, 40, 0); t.fire.position.set(FORT_GUNS[i][0], 70, FORT_GUNS[i][1]); e.obj.add(t.fire); });
  if (old){ e.obj.position.copy(old.position); if (!(real && e.fort)){ e.obj.rotation.order = old.rotation.order; e.obj.rotation.copy(old.rotation); e.obj.scale.copy(old.scale); } /* P104: a fortress or camp keeps its own turn and size (the stand-in's were copied over them, so they all faced the same way and hung off their islands) */ e.obj.visible = old.visible; scene.remove(old); if (old.userData.standIn !== true){ old.remove(e.fire); freeModel(old); } if (e.dismastT > 0) (e.obj.userData.sails || []).forEach(s => s.visible = false); }
  else if (e.fort) e.obj.position.set(e.x, e.baseY, e.y);
  scene.add(e.obj); }
export function rebuildEnemies(){ enemies.forEach(e => buildEnemy(e, e.real || alwaysReal(e))); }
enemies.forEach(e => buildEnemy(e, false));
// one model per frame, the closest first, so nothing stalls; ships far behind you give their parts back
let farCheck = 0;
function realizeNear(){ const S = G.S, r = NEAR_BUILD(); let best = null, bd = r;
  for (const e of enemies){ if (e.real || (e.dead && (e.respawn > 60 && !e.sinkT))) continue; const d = dist(e, S); if (d < bd){ bd = d; best = e; } }
  if (best) buildEnemy(best, true);
  if ((farCheck += G.dt || 1/60) > .15){ farCheck = 0; // P84: by time, not frames, so it keeps up at 30 frames a second
    const drop = r + 2200; for (const e of enemies) if (e.real && !alwaysReal(e) && dist(e, S) > drop){ buildEnemy(e, false); break; } } }
export function realizeAllNear(reach){ for (const e of enemies) if (!e.real && dist(e, G.S) < reach) buildEnemy(e, true); }
document.addEventListener('crew', rebuildEnemies);
document.addEventListener('spawnraider', () => spawnNear('skiff'));

// Pirates grow with you: once you sail a bigger ship, some raider boats come back as skiffs and some skiffs as galleys.
// (Danger also grows by area: the Shallows are safe, galleys and fortresses wait far out from the start.)
// P84 (Nicholas: at level 14 he still met only small pirates near home): your level counts too. From level 8 the pirates
// near home sail as if you had a ship one size bigger, and get the toughness of the middle waters; from level 12, two sizes and the far waters.
const lvBoost = () => { const L = myLevel(); return L >= 12 ? 2 : L >= 8 ? 1 : 0; };
function growPirate(e){
  if (side(e) !== 'pirate' || e.guard || e.arena) return;
  const b = lvBoost(); e.lvl = Math.max(lvAt(e.home || e), b);
  e.kind0 = e.kind0 || e.kind; const t = Math.max(rank(), b + 1) + ((TOD.night || 0) > .5 ? 1 : 0), r = Math.random(); // P82: at night, as if you were a size bigger
  const k = e.kind0 === 'dinghy' && t >= 1 && r < .5 ? 'skiff' : e.kind0 === 'skiff' && t >= 2 && r < .35 ? 'galley' : e.kind0 === 'galley' && rank() >= 4 && r < .12 ? 'pirateH' : e.kind0; /* P124: late in the game a few pirate hexeres roam */
  if (k !== e.kind){ e.kind = k; e.spec = ENEMIES[k]; buildEnemy(e); }
}
// P84: every 20 s the pirates out of sight catch up with your level, so a strong player meets bigger ships without waiting for them to sink and come back
let growT = 20;
function growFar(dt){ if ((growT -= dt) > 0) return; growT = 20; for (const e of enemies) if (!e.real && !e.dead && side(e) === 'pirate' && !e.guard && !e.night && dist(e, G.S) > 2600) growPirate(e); }
/* P134 (Nicholas: Paros could not be taken, the first guard was back before the last one sank): an island's own ships (its patrol
   and its fortress's guards) do not come back while that fortress lies in ruins. Their clock stands still until it is rebuilt or
   the island changes hands. Camps and named pirates keep their own rules. */
const heldAway = e => { const f = e.isle && e.isle.fort; return !!(f && f.dead && !f.camp && !e.named && !e.mother && (e.guard ? f.guards.includes(e) : e.isle.patrol === e)); };
function respawn(e){
  growPirate(e);
  const wantK = e.isle && e.isle.city ? e.isle.city + (/[QH]$/.test(e.kind) ? e.kind.slice(-1) : '') : null; // a quinquereme guard stays a quinquereme for the new owner
  if (!e.named && e.guard && e.isle.fort && e.isle.fort.owner !== 'pirate' && e.isle.city && e.kind !== wantK){ e.kind = wantK; e.spec = ENEMIES[e.kind]; e.city = e.isle.city; buildEnemy(e); }
  if (side(e) === 'navy' && !e.guard && e.isle.city && e.kind !== e.isle.city){ e.kind = e.isle.city; e.spec = ENEMIES[e.kind]; e.city = e.kind; buildEnemy(e); }
  if (e.towers) resetTowers(e);
  Object.assign(e, {x:e.home.x, y:e.home.y, hull:e.spec.hull, dead:false, sinkY:0, sinkT:0, kick:0, mode:'patrol', v:0, leg:1, wait:0, angry:false, attacked:false, foe:null, prey:null, scare:null}); e.obj.visible = true; }

// Arena champions (arena.js): pirates who fight to the end inside the walls. They never respawn.
// P81: lane, spd, orbit, ring and tacT were missing here, so arena ships broke (NaN) as soon as they chased you
export function spawnArena(kind, x, y, home, mods = {}){
  const base = ENEMIES[kind], spec = {...base, leash:4000, sight:1400, hull:Math.round((mods.hull || base.hull)*(mods.k || 1)), dmg:(mods.dmg || base.dmg)*(mods.kd || 1), ...(mods.fighters ? {fighters:mods.fighters} : {}), ...(mods.name ? {name:mods.name} : {}), ...(mods.gold ? {gold:mods.gold} : {})};
  const e = {kind, city:null, spec, x, y, home, a:Math.atan2(home.y - y, home.x - x), v:0, hull:spec.hull, cool:1, mode:'patrol', pa:0, dead:false, sinkY:0, respawn:1e9, obj:null, leg:1, wait:0,
    angry:false, attacked:false, foe:null, lost:0, calm:0, lane:0, spd:1, orbit:Math.random() < .5 ? 1 : -1, ring:200 + Math.random()*120, tacT:0, arena:true, ...(mods.look ? {look:mods.look} : {}), ...(mods.model ? {model:mods.model} : {}), ...(mods.charger ? {charger:mods.charger} : {})};
  buildEnemy(e); enemies.push(e); startFight(e); return e;
}
export function clearArena(){ for (let i=enemies.length-1;i>=0;i--) if (enemies[i].arena){ const e = enemies[i]; scene.remove(e.obj); if (e.rushLine) scene.remove(e.rushLine); enemies.splice(i, 1); } }

// Builder tool: drop a skiff right next to you.
export function spawnNear(kind = 'skiff'){
  const e = enemies.find(e => e.kind === kind && (e.dead || Math.hypot(e.x - G.S.x, e.y - G.S.y) > 1500)) || enemies.find(e => e.kind === kind);
  respawn(e); e.x = G.S.x + Math.cos(G.S.a + 1.2)*380; e.y = G.S.y + Math.sin(G.S.a + 1.2)*380; e.home = {x:e.x, y:e.y};
}

// ---- your fleet at sea (P52) ----
// A ship of yours with a captain, out on a trip (fleet.js), really sails: a loop through the waters around Kallisto. It fights
// any raider it meets, and comes to help when you're fighting near it. Your crew never shoots it. It never sinks: badly hurt,
// its captain limps home for repairs (the trip ends early). It shows green on the little map.
const ALLIES = new Map();
function allyRoute(){ const R = 2600 + Math.random()*2600, a0 = Math.random()*6.28;
  return [0, 1, 2, 3, 4].map(k => { const a = a0 + k*1.2566, p = {x:HOME.x + Math.cos(a)*R, y:HOME.y + Math.sin(a)*R}; pushOut(p, 220); return p; }); }
function makeAlly(t, c){
  const sh = SHIPS[t], route = allyRoute(), S = G.S;
  const spec = {name:`${c.n}'s ${sh.name.toLowerCase()}`, side:'ally', model:sh.model, hull:sh.hull, speed:sh.speed*.75, turn:sh.turn, fighters:Math.max(1, Math.round(sh.fighters*.6)), dmg:1.8,
    sight:650, leash:1e9, len:sh.len, beam:sh.beam, gold:[0, 0], wood:0, look:{...((S.looks || {})[t] || {}), flag:S.crewName ? S.look.flag : 'none', men:Math.max(sh.men[0], Math.round(sh.men[1]*.4))}};
  const e = {kind:'ally', ally:true, tier:t, captain:c, spec, x:HOME.x + (route[0].x - HOME.x)*.35, y:HOME.y + (route[0].y - HOME.y)*.35, a:Math.random()*6.28, v:0, hull:(S.hulls || {})[t] ?? sh.hull, cool:1,
    mode:'patrol', pa:0, dead:false, sinkY:0, respawn:1e9, obj:null, leg:0, wait:0, angry:false, attacked:false, foe:null, lost:0, calm:0, route, home:route[0],
    lane:0, spd:1, orbit:Math.random() < .5 ? 1 : -1, ring:220, tacT:0, spotT:0};
  pushOut(e, 220); buildEnemy(e); enemies.push(e); return e;
}
function dropAlly(t){ const e = ALLIES.get(t); if (!e) return; scene.remove(e.obj); const i = enemies.indexOf(e); if (i >= 0) enemies.splice(i, 1); ALLIES.delete(t);
  G.S.hulls = {...(G.S.hulls || {}), [t]:Math.max(1, Math.round(e.hull))}; }
// keep the ships at sea in step with the captains' trips
function syncAllies(){
  const S = G.S, caps = S.captains || {};
  for (const [k, c] of Object.entries(caps)){ const t = +k, out = c.out && t !== S.tier && (S.owned || []).includes(t);
    if (out && !ALLIES.has(t)) ALLIES.set(t, makeAlly(t, c)); else if (!out && ALLIES.has(t)) dropAlly(t); }
  for (const t of [...ALLIES.keys()]) if (!caps[t]) dropAlly(t);
}
function allyHome(e){ const c = e.captain; c.out = false; c.t = CAPTAIN.restSeconds*3; dropAlly(e.tier); if (dist(e, G.S) < 2500) toast(`${c.n} limps home`, 3.5); }
function ally(e, dt){
  // your fight first (if it's near), then any raider it sees
  const yours = combatState.target, tgt = yours && !yours.fort && !yours.dead && dist(e, yours) < 1800 ? yours
    : enemies.find(o => !o.dead && side(o) === 'pirate' && dist(o, e) < e.spec.sight) || null;
  if (tgt){ if (e.mode !== 'chase' && tgt === yours && !e.helpTip){ e.helpTip = true; toast(`${e.captain.n} comes to help you!`, 2.5); } e.mode = 'chase'; fight(e, tgt, dt); return; }
  e.mode = 'patrol'; e.helpTip = false; sail(e, dt, e.spec.speed*.6, 3);
}

// ---- Polycrates, the pirate king: the end of chapter one ----
// He waits off his pirate fortress (BOSS.lair) with two skiffs, once the last goal comes up. He chases you when you come
// close, throws flaming volleys now and then, and calls two more skiffs at half hull. He never heals.
export const boss = {e:null};
function bossShip(kind, at, extra = {}){
  const spec = {...ENEMIES[kind], leash:BOSS.leash, sight:BOSS.sight, ...(extra.spec || {})};
  const e = {kind, city:null, spec, x:at.x, y:at.y, home:{x:at.x, y:at.y}, a:Math.random()*6.28, v:0, hull:spec.hull, cool:2, mode:'patrol', pa:Math.random()*6.28, dead:false, sinkY:0, respawn:1e9,
    obj:null, leg:1, wait:0, angry:false, attacked:false, foe:null, lost:0, calm:0, lane:0, spd:1, orbit:Math.random() < .5 ? 1 : -1, ring:200 + Math.random()*120, tacT:0, temp:true, ...extra, spec};
  pushOut(e, 160); buildEnemy(e); enemies.push(e); return e;
}
// P85: the chart to his lair. P86: one piece in every fortress; with LAIR_NEED of them he appears, and the chart shows where.
const chartForts = () => enemies.filter(e => e.fort && !e.camp && e.isle);
export const chartGot = () => chartForts().map(f => f.isle.name).filter(n => (G.S.lairChart || []).includes(n));
export const chartDone = () => chartGot().length >= LAIR_NEED;
export function chartPiece(name){ const S = G.S; if ((S.lairChart || []).includes(name)) return; S.lairChart = [...(S.lairChart || []), name]; save();
  const n = chartGot().length; sfx('chime'); if (n <= LAIR_NEED) toast(n >= LAIR_NEED ? 'The chart is whole! The pirate king\'s lair is on your chart' : `A piece of the pirate king's chart: ${n} of ${LAIR_NEED}`, 5); }
document.addEventListener('chartpiece', ev => { const all = ev.detail === 'all', left = chartForts().map(f => f.isle.name).filter(n => !chartGot().includes(n)); (all ? left : left.slice(0, 1)).forEach(chartPiece); });
export function spawnBoss(){
  const at = {x:LAIR.x, y:LAIR.y}; // in the middle of the wine-dark water
  const e = bossShip('galley', at, {boss:true, look:{paint:'drowned', sail:'rot'}, fireT:BOSS.fireEvery, called:false,
    spec:{name:BOSS.name, model:BOSS.model, hull:BOSS.hull, speed:BOSS.speed, turn:BOSS.turn, fighters:BOSS.fighters, dmg:BOSS.dmg, gold:BOSS.gold, wood:BOSS.wood, bronze:BOSS.bronze, len:BOSS.len, beam:BOSS.beam}});
  e.obj.scale.setScalar(BOSS.scale); boss.e = e; if (G.S.bossHull > 0) e.hull = Math.min(e.hull, G.S.bossHull); // he keeps his wounds if you leave and come back
  for (let i=0;i<BOSS.escorts;i++) bossShip('skiff', {x:at.x + Math.cos(i*3.1 + 1)*260, y:at.y + Math.sin(i*3.1 + 1)*260});
}
function bossDown(e){
  if (e.rushLine) e.rushLine.visible = false; givePiece(11, 'king'); /* P71: his flagship's plans */ givePiece(13, 'king:paralos'); givePiece(12, 'king:hexeres'); /* P120 */ boss.e = null; progress('boss'); G.S.chapter = Math.max(G.S.chapter || 0, 1); award('king'); save(); G.shake = 1;
  toast('Polycrates\' flagship breaks apart! The pirate king is beaten.', 5); sfx('fanfare');
  setTimeout(() => document.dispatchEvent(new Event('chapterdone')), 4500);
}
// P77: the fight has three stages (the bar shows them). First flaming volleys. Below 60% he also throws fire pots at where you're going: a red ring shows where each lands.
// Below half two skiffs join him. Below 25% he turns and charges: a red path on the water shows where. Get out of it.
const makeRushLine = () => { const l = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({color:'#ff3d22', transparent:true, opacity:0, depthWrite:false})); l.rotation.x = -Math.PI/2; l.rotation.order = 'YXZ'; l.visible = false; l.renderOrder = 2; scene.add(l); return l; };
function throwPot(e){ const S = G.S, lead = G.v*FORTS.stoneFlight*.8, st = STONES[stoneI++ % STONES.length], sp = 30 + Math.random()*90, ang = Math.random()*6.28;
  Object.assign(st, {live:true, t:0, pot:true, x0:e.x, y0:e.y, tx:S.x + Math.cos(S.a)*lead + Math.cos(ang)*sp, ty:S.y + Math.sin(S.a)*lead + Math.sin(ang)*sp}); st.m.visible = st.r.visible = true; }
function bossThink(e, dt){
  const S = G.S, d = dist(e, S), K = e.hull/e.spec.hull;
  for (const r of LAIR_ROCKS){ const dx = e.x - r.x, dy = e.y - r.y, h = Math.hypot(dx, dy) || 1, m = r.r + e.spec.beam*.5; if (h < m){ e.x = r.x + dx/h*m; e.y = r.y + dy/h*m; } } // he goes around the rocks too
  const fighting = e.mode === 'chase' || e.rushW > 0 || e.rushT > 0;
  if (fighting && !e.seen){ e.seen = true; say(e, G.S.bossHull > 0 ? 'Back for more, little fisherman?' : 'Another fool for my fires.'); }
  if (K < BOSS.potAt && !e.potTip){ e.potTip = true; say(e, 'Burn them!'); }
  if (e.stunT > 0){ charge(e, dt, BOSS, fighting, d, K); return; }
  if (e.mode === 'chase' && d < rangeOf(e.spec)*1.1 && (e.fireT -= dt) <= 0){ e.fireT = BOSS.fireEvery; salvo(e, null, BOSS.fireArrows, BOSS.dmg, 60, true); sfx('horn', e); }
  if (K < BOSS.potAt && fighting && d < 1100 && (e.potT = (e.potT ?? 2) - dt) <= 0){ e.potT = BOSS.potEvery; for (let i = 0; i < BOSS.pots; i++) throwPot(e); sfx('catapult', e); }
  if (!e.called && K < .5){ e.called = true; say(e, 'To me, my wolves!'); for (let i=0;i<2;i++) startFight(bossShip('skiff', {x:e.x + Math.cos(e.a + 1.6 + i*3.1)*320, y:e.y + Math.sin(e.a + 1.6 + i*3.1)*320})); sfx('horn', e); }
  if (K < BOSS.rushAt && !e.chargeTip && (e.rushW > 0)){ e.chargeTip = true; say(e, 'Enough! I will break you myself!'); setTimeout(() => toast('Get out of the red path. Lure him into the rocks!', 4), 2200); }
  charge(e, dt, BOSS, fighting, d, K);
  // P81: his fortress on the great rock joins in below half: stones at you while you fight near it
  const rock = LAIR_ROCKS[0]; if (K < .5 && fighting && Math.hypot(S.x - rock.x, S.y - rock.y) < 1350 && (e.rockT = (e.rockT ?? 3) - dt) <= 0){ e.rockT = 7; lobStone(rock.x, rock.y, false); }
}
// P77/P81: the charge, for the pirate king and the arena's champion. C: {rushAt, rushEvery, rushWarn, rushTime, rushK, rushDmg, speed}.
// A warning (a red path on the water), then straight ahead. A charger that runs into rock (the lair's stacks) is stunned and hurt.
function charge(e, dt, C, fighting, d, K){
  const S = G.S, line = e.rushLine || (e.rushLine = makeRushLine());
  if (e.stunT > 0){ e.stunT -= dt; e.v *= Math.exp(-dt*3); line.visible = false; return; }
  if (K < C.rushAt && fighting && !(e.rushW > 0) && !(e.rushT > 0) && d < 1000 && (e.rushCd = (e.rushCd ?? 1) - dt) <= 0){ e.rushW = C.rushWarn; e.rushHit = false; sfx('horn', e); sfx('drum', e); }
  if (e.rushW > 0){ e.rushW -= dt; e.v *= Math.exp(-dt*2); if (e.rushW > .7) e.a += angDiff(Math.atan2(S.y - e.y, S.x - e.x), e.a)*Math.min(1, dt*2.2);
    const L = C.speed*C.rushK*C.rushTime; line.visible = true; line.position.set(e.x + Math.cos(e.a)*L/2, waveAt(e.x, e.y, G.t) + 2, e.y + Math.sin(e.a)*L/2); line.rotation.y = -e.a; line.scale.set(L, e.spec.beam*1.05, 1); line.material.opacity = .2 + .22*Math.abs(Math.sin(G.t*9));
    if (e.rushW <= 0){ e.rushT = C.rushTime; G.shake = Math.min(1, (G.shake || 0) + .4); } }
  else if (e.rushT > 0){ e.rushT -= dt; e.v = C.speed*C.rushK; e.x += Math.cos(e.a)*e.v*dt; e.y += Math.sin(e.a)*e.v*dt; line.material.opacity = .22;
    const dx = S.x - e.x, dy = S.y - e.y, along = dx*Math.cos(e.a) + dy*Math.sin(e.a), side = Math.abs(-dx*Math.sin(e.a) + dy*Math.cos(e.a));
    if (!e.rushHit && !G.sinking && !(G.graceT > 0) && Math.abs(along) < e.spec.len*.55 && side < e.spec.beam*.55 + ship().beam*.5){ e.rushHit = true; S.hull -= C.rushDmg; G.hurt = 1; G.shake = 1; G.kick = .25; sfx('ram', e); G.pops = [...(G.pops || []), {t:G.t, txt:`-${C.rushDmg}`, x:S.x, y:S.y, c:'#ff8a6a'}];
      if (S.hull <= 0){ sink(); enemies.forEach(o => { if (o.mode === 'chase') o.mode = 'return'; o.angry = false; o.attacked = false; }); crimeT = 0; } }
    const nx = e.x + Math.cos(e.a)*e.spec.len*.5, ny = e.y + Math.sin(e.a)*e.spec.len*.5, rock = e.boss && LAIR_ROCKS.find(r => Math.hypot(nx - r.x, ny - r.y) < r.r + 10);
    if (rock || (e.arena && e.wallHit && e.rushT < C.rushTime - .3)){ // into the rocks: stunned, and it costs him
      const hurt = Math.round(e.spec.hull*.06); e.hull -= hurt; e.hitT = .4; e.kick = .3; e.stunT = 4; e.rushT = 0; e.rushCd = C.rushEvery; e.mode = 'chase'; line.visible = false; G.shake = 1; sfx('ram', e); sfx('crowd');
      G.pops = [...(G.pops || []), {t:G.t, txt:`-${hurt}`, x:e.x, y:e.y, c:'#ffd27a'}]; if (!e.stunTip){ e.stunTip = true; toast('He crashed! Hit him now', 3); } if (e.hull <= 0) sinkEnemy(e, true); return; }
    if (e.rushT <= 0 || landDist(e.x, e.y) < e.spec.beam){ e.rushT = 0; e.rushCd = C.rushEvery; e.mode = 'chase'; line.visible = false; } }
  else line.visible = false;
}
const say = (e, line) => { toast(`${e.spec.name.split(',')[0]}: "${line}"`, 3.2); sfx('horn', e); };

const angDiff = (want, a) => { const d = want - a; return d - Math.PI*2*Math.floor((d + Math.PI)/(Math.PI*2)); }; // P70: the short way round, however far the angle has wound up
// Look ahead for land and turn to the side with open water. The side sticks until the way is clear, so ships don't wobble.
function avoidLand(e, want){
  const L = Math.max(150, e.v*2.4) + e.spec.len*.5, b = e.spec.beam;
  const free = a => landDist(e.x + Math.cos(a)*L, e.y + Math.sin(a)*L) > b*1.6 && landDist(e.x + Math.cos(a)*L*.5, e.y + Math.sin(a)*L*.5) > b*1.2;
  if (free(want)){ e.avoid = 0; return want; }
  if (!e.avoid) e.avoid = landDist(e.x + Math.cos(want + .9)*L, e.y + Math.sin(want + .9)*L) >= landDist(e.x + Math.cos(want - .9)*L, e.y + Math.sin(want - .9)*L) ? 1 : -1;
  for (let k=1; k<=9; k++){ const a = want + e.avoid*k*.33; if (free(a)) return a; }
  return want + e.avoid*Math.PI*.6;
}
function steer(e, tx, ty, speed, dt){
  if (e.dismastT > 0) speed *= ABILITIES.chain.slow; // its sail is down: it can barely move
  const want = avoidLand(e, Math.atan2(ty - e.y, tx - e.x)), diff = angDiff(want, e.a), turn = Math.max(-1, Math.min(1, diff)) * e.spec.turn;
  e.a += turn * dt; e.heel = (e.heel || 0) + (Math.max(-.2, Math.min(.2, -turn*e.v/e.spec.speed*.12)) - (e.heel || 0))*Math.min(1, dt*3);
  e.v += (speed*Math.max(.25, Math.cos(diff)) - e.v) * Math.min(1, dt*.6); // other ships are heavy too
  // The Shallows are off limits to big ships: at the edge, slide along it instead of stopping. Small raiders come in (P65).
  let moved = false;
  for (const turn of [0, .5, -.5, 1, -1, 1.6, -1.6]){
    const h = e.a + turn, nx = e.x + Math.cos(h)*e.v*dt, ny = e.y + Math.sin(h)*e.v*dt;
    if (side(e) === 'merchant' || e.bandit || e.ally || smallRaider(e) || provoked(e) || zoneAt(nx, ny) !== 0){ /* P139: an angry city's warships follow you into the Shallows */ e.x = nx; e.y = ny; if (turn) e.a += Math.sign(turn)*Math.min(Math.abs(turn), e.spec.turn*1.2*dt); moved = true; break; }
  }
  if (!moved) e.v *= .9;
  if (e.shx || e.shy){ const k = Math.exp(-dt*1.6); e.x += e.shx*dt; e.y += e.shy*dt; e.a += (e.spin || 0)*dt; e.shx *= k; e.shy *= k; e.spin = (e.spin || 0)*k; pushOut(e, e.spec.beam*.6, true);
    if (Math.abs(e.shx) + Math.abs(e.shy) < 2){ e.shx = e.shy = 0; e.spin = 0; } }
  // Keep raiders from piling onto the same spot.
  for (const o of enemies){ if (o === e || o.dead || o.fort) continue; const dx = e.x - o.x, dy = e.y - o.y; if (Math.abs(dx) > 400 || Math.abs(dy) > 400) continue;
    const d = Math.hypot(dx, dy) || 1, min = (e.spec.beam + o.spec.beam)*1.6;
    if (d < min){ e.x += dx/d*(min - d)*.5; e.y += dy/d*(min - d)*.5; }
    else if (d < min*2.6){ const k = (min*2.6 - d)/(min*1.6)*45*dt; e.x += dx/d*k; e.y += dy/d*k; } }
  if (hullAground(e, e.spec.len, e.spec.beam, 1)) e.v *= .6; // P99 (Nicholas): the whole hull, bow to stern, like the player's ship (was one wide circle at the middle)
  e.x = Math.max(60, Math.min(WORLD-60, e.x)); e.y = Math.max(60, Math.min(WORLD-60, e.y));
}

// P65: the Shallows are only safe from big ships. Bandits and small raiders fight you there, but not right off the Kallisto pier.
const smallRaider = e => side(e) === 'pirate' && e.spec.len <= 72;
const homeWaters = () => Math.hypot(G.S.x - HOME.x, G.S.y - HOME.y) < 1200;
// P139 (Nicholas: "the ships don't attack me, the fort does not shoot", in v1.0 too): Paros stands on the edge of the Shallows and
// Naxos inside them, so a city you attacked from there could never hit back. The Shallows still keep you safe from anyone you haven't
// provoked; a city fortress or warship you made angry (or whose waters you trespass in) fights you there too.
const provoked = e => !!(e && ((e.siege && e.angry) || (e.city && (e.angry || e.trespass) && (e.fort || side(e) === 'navy')))); // P141: siege attackers too
const playerSafe = (e) => (zoneAt(G.S.x, G.S.y) === 0 && !(e && (e.bandit || provoked(e) || (smallRaider(e) && !homeWaters())))) || G.sheetOpen || !!G.dock || !G.settings.dev.raiders || G.graceT > 0;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Fighting: close in from the side, then keep moving. Every few seconds a ship picks a new move:
//  circle  - sail round the target at its own distance, broadside on, either way round
//  pass    - a fast run past the target's side and out the other end, then come about
//  wide    - pull back to a longer range (always, once badly hurt)
// so a fight is ships weaving around each other rather than two ships parked side by side.
function fight(e, tgt, dt){
  const o = tgt || G.S, d = dist(e, o);
  e.spotT += dt; const sp = e.spec.speed*(e.spotT < COMBAT.windup ? .5 : 1); // a slow start after spotting you, so there's time to react
  e.tacT -= dt;
  if (e.tacT <= 0){
    const r = Math.random();
    e.tac = r < .45 ? 'circle' : r < .8 ? 'pass' : 'wide';
    if (Math.random() < .35) e.orbit = -e.orbit;
    e.ring = 170 + Math.random()*130; e.tacT = 4 + Math.random()*5;
    if (e.tac === 'pass'){ const a = Math.atan2(o.y - e.y, o.x - e.x) + e.orbit*.45; e.passTo = {x:o.x + Math.cos(a)*380, y:o.y + Math.sin(a)*380}; }
  }
  if (e.hull < e.spec.hull*.3) e.tac = 'wide';
  if (d > 520){ const a = Math.atan2(e.y - o.y, e.x - o.x) + e.orbit*.5; steer(e, o.x + Math.cos(a)*e.ring, o.y + Math.sin(a)*e.ring, sp, dt); } // closing in, aimed beside the target
  else if (e.tac === 'pass'){ steer(e, e.passTo.x, e.passTo.y, sp, dt); if (dist(e, e.passTo) < 100) e.tacT = 0; }
  else { const R = e.tac === 'wide' ? e.ring + 160 : e.ring, s = Math.atan2(e.y - o.y, e.x - o.x) + e.orbit*.75;
    steer(e, o.x + Math.cos(s)*R, o.y + Math.sin(s)*R, sp*.9, dt); }
  e.cool -= dt;
  if (d < rangeOf(e.spec) && e.cool <= 0 && broadside(e, o)){ e.cool = COMBAT.enemyShotEvery*(.75 + Math.random()*.5); salvo(e, tgt, e.spec.fighters, e.spec.dmg, 140); }
}
function startFight(e){ if (e.mode !== 'chase'){ e.mode = 'chase'; e.cool = COMBAT.firstShot; e.spotT = 0; } }
// Follow a route of points; wait a moment at each end (merchants unloading).
// Each ship keeps its own lane a little to one side of the route line, so ships on one route don't sail nose to tail.
function sail(e, dt, speed, pause){
  const n = e.route.length, p = e.route[e.leg % n], q = e.route[(e.leg + n - 1) % n];
  const dx = p.x - q.x, dy = p.y - q.y, l = Math.hypot(dx, dy) || 1;
  let tx = p.x - dy/l*e.lane, ty = p.y + dx/l*e.lane;
  if (landDist(tx, ty) < 140){ tx = p.x; ty = p.y; }
  if (e.wait > 0){ e.wait -= dt; steer(e, tx, ty, 0, dt); return; }
  steer(e, tx, ty, speed*e.spd, dt);
  if (Math.hypot(e.x - tx, e.y - ty) < 110){ e.leg++; e.wait = pause*(.5 + Math.random()); }
}

function pirate(e, dt){
  if (e.calmT > 0) e.calmT -= dt; // P105: the ship that sank you leaves you alone for a while after a revive
  const S = G.S, d = dist(e, S), fromHome = dist(e, e.home), safe = playerSafe(e) || e.calmT > 0;
  if (e.foe && (e.foe.dead || dist(e, e.foe) > 800)) e.foe = null;
  if (e.mode === 'chase' && !e.foe && (safe || fromHome > e.spec.leash || d > e.spec.sight*1.6)) e.mode = 'return';
  else if (e.mode !== 'chase' && !safe && d < e.spec.sight && fromHome < e.spec.leash*.8){
    startFight(e);
    if (!S.raidHint && !e.bandit && !e.boss && !e.temp){ S.raidHint = true; toast('Raiders!', 5); }
  }
  if (e.mode === 'chase'){
    // the player comes first; a navy ship that shot at them is next
    const onPlayer = !safe && d < e.spec.sight*1.6 && fromHome < e.spec.leash;
    fight(e, onPlayer || !e.foe ? null : e.foe, dt);
  } else if (e.mode === 'hunt'){
    // going after a merchant; gives up if it gets away or leads too far from home
    const m = e.prey;
    if (!m || m.dead || fromHome > e.spec.leash || dist(e, m) > e.spec.sight*1.8){ e.prey = null; e.mode = 'return'; }
    else fight(e, m, dt);
  } else if (e.mode === 'return'){
    steer(e, e.home.x, e.home.y, e.spec.speed*.7, dt);
    if (fromHome < 120) e.mode = 'patrol';
  } else {
    const m = enemies.find(o => !o.dead && side(o) === 'merchant' && dist(o, e) < e.spec.sight && zoneAt(o.x, o.y) !== 0);
    if (m && !e.guard && fromHome < e.spec.leash*.7){ e.prey = m; e.mode = 'hunt'; e.cool = COMBAT.firstShot; e.spotT = 0; return; }
    const pr = e.guard ? e.ring*.45 : e.ring + 100; // a fortress's guards stay where you can see them
    e.pa += dt*.12*e.orbit; steer(e, e.home.x + Math.cos(e.pa)*pr, e.home.y + Math.sin(e.pa)*pr, e.spec.speed*.4*e.spd, dt);
  }
}

function merchant(e, dt){
  const S = G.S, d = dist(e, S);
  if (e.scare && (e.scare.dead || dist(e, e.scare) > 900)) e.scare = null;
  if (e.scare && !e.attacked){ e.mode = 'flee'; const o = e.scare; steer(e, e.x + (e.x - o.x)*10, e.y + (e.y - o.y)*10, e.spec.speed*1.3, dt); return; } // running from pirates
  if (e.attacked){
    // run straight away from the player, a little faster than usual
    e.mode = 'flee'; steer(e, e.x + (e.x - S.x)*10, e.y + (e.y - S.y)*10, e.spec.speed*1.3, dt);
    if (d > 700) e.calm -= dt; else e.calm = WITNESS.calm;
    if (e.calm <= 0){ e.attacked = false; e.mode = 'patrol'; }
    return;
  }
  if (e.fear > 0){ e.mode = 'flee'; steer(e, e.x + (e.x - S.x)*10, e.y + (e.y - S.y)*10, e.spec.speed*1.25, dt); if (d > 900) e.fear -= dt; return; }
  e.mode = 'patrol'; sail(e, dt, e.spec.speed, 6);
}

function navy(e, dt){
  const S = G.S, d = dist(e, S), safe = playerSafe(e);
  if (e.angry){
    e.lost = d > e.spec.sight*1.6 || safe ? e.lost + dt : 0;
    if (e.lost > WITNESS.forget){ e.angry = false; e.lost = 0; if (d < 2000) toast('You lost them', 3); }
  }
  let tgt = e.angry && !safe ? 'player' : null;
  const offStation = e.guard && dist(e, e.home) > (e.roamR || 900); // P67: a fortress's guards don't chase far from it, and never leave on raids: the card counts them, so they must be there
  if (!tgt && !offStation){ let bd = e.spec.sight; for (const o of enemies){ if (o.dead || !(side(o) === 'pirate' || (side(o) === 'navy' && o.city !== e.city))) continue; const od = dist(e, o); if (od < bd && zoneAt(o.x, o.y) !== 0){ bd = od; tgt = o; } } }
  if (tgt){ startFight(e); fight(e, tgt === 'player' ? null : tgt, dt); return; }
  // P107: a squad at sea: the leader sails the route, the others hold station off its quarters; if the leader is sunk they go on alone
  if (e.roam){ const L = e.lead && !e.lead.dead ? e.lead : null; e.mode = 'patrol';
    if (L){ const s = e.wing % 2 ? 1 : -1, back = 70 + 50*Math.ceil(e.wing/2), side = 60*Math.ceil(e.wing/2)*s, c = Math.cos(L.a), n = Math.sin(L.a);
      const tx = L.x - c*back - n*side, ty = L.y - n*back + c*side, gap = Math.hypot(tx - e.x, ty - e.y); steer(e, tx, ty, Math.min(e.spec.speed, e.spec.speed*.45 + gap*.6), dt); }
    else sail(e, dt, e.spec.speed*.5, 2);
    return; }
  // every few minutes a warship sails out to attack the nearest enemy island, then comes home
  e.raidT = (e.raidT ?? ISLES.raidEvery[0]*Math.random()*1.5) - dt;
  if (offStation){ e.mode = 'return'; steer(e, e.home.x, e.home.y, e.spec.speed*.8, dt); return; }
  if (!e.goal && !e.guard && !leaderDown(e.city) && e.raidT <= 0 && e.hull > e.spec.hull*.6){
    let best = null, bd = Infinity;
    for (const is of ISLANDS){ if (!is.patrol || is.capital || !is.city || is.city === e.city || (is.fort && is.fort.held)) continue; /* P138: islands you hold are left alone */ const d = dist(is, e); if (d < bd){ bd = d; best = is; } }
    e.goal = best; e.stay = 0; if (!best) e.raidT = 30;
  }
  const g = e.goal;
  if (g){
    if (!e.siege && (g.city === e.city || e.hull < e.spec.hull*.4 || e.stay > ISLES.raidStay)){ e.goal = null; e.raidT = ISLES.raidEvery[0] + Math.random()*(ISLES.raidEvery[1] - ISLES.raidEvery[0]); return; }
    const a = Math.atan2(e.y - g.y, e.x - g.x) + .25*e.orbit, R = g.r + 380 + e.ring; // circle the island offshore, with room to fight
    steer(e, g.x + Math.cos(a)*R, g.y + Math.sin(a)*R, e.spec.speed*.8, dt); e.mode = 'raid';
    if (dist(e, g) < R + 250) e.stay += dt;
    return;
  }
  e.mode = 'patrol'; sail(e, dt, e.spec.speed*.45, 0);
}

// A fort can't move. Archers on its walls shoot salvos at you in range; its catapults throw stones much farther.
// Left alone for a while, its masons patch the walls.
function fortThink(e, dt){
  e.cool -= dt; e.quiet = (e.quiet || 0) + dt;
  if (e.quiet > FORTS.healAfter && e.hull < e.spec.hull) e.hull = Math.min(e.spec.hull, e.hull + FORTS.heal*dt);
  // P137 (Nicholas: Sparta's and Athens's harbors stayed shut): a city fortress you shot and left standing stayed angry for good, so its
  // city turned you away at every harbor until you sank or restarted. Now it forgets like a navy ship does, only slower.
  if (e.angry && e.city && !e.trespass){ e.lost = dist(e, G.S) - (e.reach || 0) > e.spec.sight*1.6 || playerSafe(e) ? (e.lost || 0) + dt : 0; if (e.lost > WITNESS.fortForget){ e.angry = false; e.lost = 0; } }
  if (!hostile(e) || playerSafe(e) || G.sinking) return;
  const d = dist(e, G.S) - (e.reach || 0), K = e.farK || 1;
  if (!e.camp && d < FORTS.stoneRange*K + 250) G.fortCam = {k:e.isle && e.isle.name === 'Thasos' ? FORTS.thasos.cam : FORTS.cam(K), t:G.t, x:e.x, y:e.y, lean:Math.min(1, (e.reach || 0)/300)}; /* lean: only forts that stand well inland need it */ /* P114: the camera pulls back for the fight (scene.js) */
  if (d < FORTS.stoneRange*K && !e.camp) e.stoneT.forEach((t, i) => { if (e.towers && e.towers[i].hp <= 0) return; e.stoneT[i] = t - dt; if (e.stoneT[i] <= 0){ e.stoneT[i] = FORTS.stoneEvery*(.85 + Math.random()*.3); throwStone(e, i); } });
  if (d > e.spec.sight || e.cool > 0) return;
  // P82: fewer archers as towers fall (and, at a bandit camp, as the bandits fall: see campLeft)
  const shooters = e.camp ? campLeft(e) : e.towers ? Math.max(1, Math.round(e.spec.fighters*(1 + towersUp(e))/5)) : e.spec.fighters; if (shooters <= 0) return;
  e.cool = FORTS.every*(.8 + Math.random()*.4); salvo(e, null, shooters, e.spec.dmg, 110);
  if (e.camp){ /* the caution card already explains it: less text on screen */ }
  else if (!G.S.fortTip){ G.S.fortTip = true; toast('Catapults! Avoid the red rings', 5); }
}

// ---- catapult stones: thrown high at where you're heading. A red ring on the water shows where each one will land ----
const stoneGeo = new T.DodecahedronGeometry(7, 0), ringGeo = new T.RingGeometry(.86, 1, 32); ringGeo.rotateX(-Math.PI/2);
const splashGeo = new T.CylinderGeometry(.7, 1, 1, 12, 1, true);
const STONES = Array.from({length:12}, () => {
  const m = mesh(stoneGeo, '#5b544c'); m.visible = false; scene.add(m);
  const r = new T.Mesh(ringGeo, new T.MeshBasicMaterial({color:'#e0442f', transparent:true, opacity:.8, depthWrite:false})); r.visible = false; scene.add(r);
  const sp = new T.Mesh(splashGeo, new T.MeshBasicMaterial({color:'#f4fbff', transparent:true, opacity:0, depthWrite:false, side:T.DoubleSide})); sp.visible = false; scene.add(sp);
  return {m, r, sp, live:false, splash:0}; });
let stoneI = 0;
// P81: a stone (or a fire pot) thrown from x0, y0 at where you're heading
export function lobStone(x0, y0, pot = false){ const S = G.S, lead = G.v*FORTS.stoneFlight*.8, st = STONES[stoneI++ % STONES.length], sp = 40 + Math.random()*40, ang = Math.random()*6.28;
  Object.assign(st, {live:true, t:0, pot, x0, y0, tx:S.x + Math.cos(S.a)*lead + Math.cos(ang)*sp, ty:S.y + Math.sin(S.a)*lead + Math.sin(ang)*sp}); st.m.visible = st.r.visible = true; sfx('catapult', {x:x0, y:y0}); }
function throwStone(f, i){
  const [lx, lz] = FORT_GUNS[i], ca = Math.cos(f.a), sa = Math.sin(f.a), S = G.S, lead = G.v*FORTS.stoneFlight*.8;
  const st = STONES[stoneI++ % STONES.length], sp = 40 + Math.random()*30, ang = Math.random()*6.28;
  Object.assign(st, {live:true, t:0, pot:false, x0:f.x + (lx*ca - lz*sa)*f.site.s, y0:f.y + (lx*sa + lz*ca)*f.site.s, tx:S.x + Math.cos(S.a)*lead + Math.cos(ang)*sp, ty:S.y + Math.sin(S.a)*lead + Math.sin(ang)*sp});
  st.m.visible = st.r.visible = true; sfx('catapult', f);
}
function updateStones(dt){
  for (const st of STONES){
    if (st.splash > 0){ st.splash -= dt; const k = 1 - st.splash/.9; st.sp.scale.set(20 + k*40, 10 + Math.sin(k*Math.PI)*60, 20 + k*40); st.sp.position.set(st.tx, waveAt(st.tx, st.ty, G.t), st.ty); st.sp.material.opacity = .85*(1 - k); if (st.splash <= 0) st.sp.visible = false; }
    if (!st.live) continue;
    st.t += dt/FORTS.stoneFlight; const k = Math.min(1, st.t);
    st.m.position.set(st.x0 + (st.tx - st.x0)*k, 70*(1 - k) + Math.sin(k*Math.PI)*300, st.y0 + (st.ty - st.y0)*k); st.m.rotation.x += dt*4; st.m.rotation.z += dt*3;
    st.r.position.set(st.tx, waveAt(st.tx, st.ty, G.t) + 1.5, st.ty); st.r.scale.setScalar(FORTS.stoneHit*(1.15 - k*.15)); st.r.material.opacity = .25 + k*.6;
    if (k < 1) continue;
    st.live = false; st.m.visible = st.r.visible = false; st.splash = .9; st.sp.visible = true; sfx('bigsplash', {x:st.tx, y:st.ty});
    const S = G.S;
    if (!G.sheetOpen && !G.sinking && !(G.graceT > 0) && Math.hypot(S.x - st.tx, S.y - st.ty) < FORTS.stoneHit){
      S.hull -= FORTS.stoneDmg; G.hurt = 1; sfx('hurt'); if (st.pot) G.burnT = Math.max(G.burnT || 0, BOSS.burnSeconds); G.kick = Math.min(.25, (G.kick || 0) + .15); G.shake = 1;
      if (!S.stoneTip){ S.stoneTip = true; toast('Hit by a stone!', 4); }
      if (S.hull <= 0){ sink(); enemies.forEach(e => { if (e.mode === 'chase') e.mode = 'return'; e.angry = false; e.attacked = false; }); crimeT = 0; }
    }
  }
}
function think(e, dt){
  if ((e.boss || e.charger) && (e.rushW > 0 || e.rushT > 0 || e.stunT > 0)) return; // charging or stunned: charge() steers
  const s = side(e); if (s === 'own') return;
  if (s === 'ally') return ally(e, dt);
  if (s === 'fort') fortThink(e, dt); else if (s === 'merchant') merchant(e, dt); else if (s === 'navy') navy(e, dt); else pirate(e, dt);
}

// ---- the witness rule ----
let crimeT = 0, crimeVictim = null, crimeCity = null;
export const hostile = e => side(e) === 'pirate' || (side(e) === 'fort' && (!e.city || e.angry || (G.hunted || {})[e.city])) || (side(e) === 'navy' && e.angry) || (side(e) === 'merchant' && e.attacked);
function crime(victim){
  if (side(victim) === 'merchant'){ victim.attacked = true; victim.calm = WITNESS.calm;
    // P82 (Nicholas): every other merchant who sees it runs for it too (they flee, they don't fight)
    for (const o of enemies) if (o !== victim && !o.dead && side(o) === 'merchant' && dist(o, victim) < 1800) o.fear = WITNESS.calm; }
  else victim.angry = true;
  crimeT = WITNESS.crimeSeconds; crimeVictim = victim; crimeCity = victim.city;
}
function witnesses(dt){
  if (crimeT <= 0) return;
  crimeT -= dt; let seen = 0;
  for (const e of enemies){
    if (e.dead || side(e) !== 'navy' || e.angry || e.city !== crimeCity) continue; // only that city's ships care
    if (dist(e, G.S) < e.spec.sight || (crimeVictim && !crimeVictim.dead && dist(e, crimeVictim) < e.spec.sight)){ e.angry = true; e.lost = 0; seen++; }
  }
  if (seen) sfx('horn');
  if (seen) toast('They saw that! Navy ships chase you', 3);
}

// ---- hit effects: little water splashes for misses, wood chips flying for hits ----
const fxGeo = new T.IcosahedronGeometry(1, 1), chipGeo = new T.BoxGeometry(2.4, 1, 1.2);
const FX = Array.from({length:60}, (_, i) => { const chip = i % 2 === 0, m = new T.Mesh(chip ? chipGeo : fxGeo, new T.MeshBasicMaterial({color:chip ? '#8a5d3e' : '#f4fbff', transparent:true, depthWrite:false}));
  m.visible = false; scene.add(m); return {m, chip, life:0}; });
let fxI = 0;
function puff(x, y, chip, n, h0 = 0, big = 1){ for (let k=0;k<n;k++){ let f; for (let j=0;j<FX.length;j++){ const c = FX[(fxI + j) % FX.length]; if (c.chip === chip){ f = c; fxI = (fxI + j + 1) % FX.length; break; } }
  const a = Math.random()*6.28, sp = 20 + Math.random()*30; Object.assign(f, {life:.7*(big > 1 ? 1.6 : 1), x, y, h:6 + h0, h0, big, vx:Math.cos(a)*sp*big, vy:Math.sin(a)*sp*big, vh:30 + Math.random()*40}); f.m.visible = true; } }
function splash(x, y){ puff(x, y, false, 5); }
function spark(x, y){ puff(x, y, true, 4); }
function updateFx(dt){ for (const f of FX){ if (f.life <= 0) continue; f.life -= dt; if (f.life <= 0){ f.m.visible = false; continue; }
  f.vh -= 140*dt; f.x += f.vx*dt; f.y += f.vy*dt; f.h = Math.max(f.h0 || 0, f.h + f.vh*dt);
  f.m.position.set(f.x, waveAt(f.x, f.y, G.t) + f.h, f.y); f.m.rotation.x += dt*9; f.m.scale.setScalar((f.chip ? 1.4 : 2 + (1 - f.life)*2)*(f.big || 1)); f.m.material.opacity = Math.min(1, f.life*2); } }

// ---- arrows ----
const arrowGeo = new T.CylinderGeometry(.9, .9, 20, 4); arrowGeo.rotateZ(Math.PI/2);
const ARROWS = Array.from({length:160}, () => { const m = mesh(arrowGeo, '#f1ece0'); m.visible = false; m.castShadow = false; m.userData.mat0 = m.material; scene.add(m); return {m, live:false}; });
const fireArrowMat = new T.MeshBasicMaterial({color:'#ff9a3c'}); // flaming arrows glow orange
const chainMat = new T.MeshBasicMaterial({color:'#2c3036'}); // chain shot: dark iron
const tmpW = new T.Vector3();
let arrowI = 0;
// Every arrow does the same damage whoever shoots it. Bigger ships win by having more archers and thicker hulls.
const lenOf = e => e ? e.spec.len : ship().len;
// Archers shoot over the sides: a target dead ahead or dead astern is out of reach until you turn side-on.
export function broadside(from, to){ const src = from || G.S, a = from ? from.a : G.S.a, tg = to || G.S;
  return Math.abs(Math.sin(Math.atan2(tg.y - src.y, tg.x - src.x) - a)) > COMBAT.sideArc; }
// Every archer aboard shoots their own arrow, a moment apart.
function salvo(from, to, n, dmg, gap, fire = !from && fireT > 0){ for (let i=0;i<n;i++) setTimeout(() => { if (!(from && from.dead) && !(to && to.dead) && !(!to && G.sinking)) shoot(from, to, dmg, fire); }, i*gap*(.7 + Math.random()*.6)); }
// from = an enemy (or null for the player); to = an enemy (or null for the player).
function shoot(from, to, dmg, fire = false, chain = false){
  const a = ARROWS[arrowI++ % ARROWS.length], src = from || G.S, sa = from ? from.a : G.S.a, al = (Math.random() - .5)*lenOf(from)*.6;
  // a bandit camp shoots from one of its archers on the beach, who leans back as the arrow flies
  const bows = from && from.camp && from.obj && from.obj.userData.archers ? from.obj.userData.archers.filter(p => p.visible) : [], bow = bows.length ? bows[Math.floor(Math.random()*bows.length)] : null;
  if (bow){ bow.getWorldPosition(tmpW); bow.userData.kick = 1; }
  Object.assign(a, {live:true, from, to, dmg, t:0, x0:bow ? tmpW.x : src.x + Math.cos(sa)*al, y0:bow ? tmpW.z : src.y + Math.sin(sa)*al, hit:Math.random() < COMBAT.hitChance + (from ? 0 : blessing().hit || 0),
    ox:(Math.random()-.5)*70, oy:(Math.random()-.5)*70, fire, chain});
  if (chain) a.hit = true; // the chain always finds the rigging
  a.m.material = chain ? chainMat : fire ? fireArrowMat : a.m.userData.mat0; a.m.scale.setScalar(chain ? 2.4 : 1); a.m.visible = true; sfx(chain ? 'volley' : 'bow', src);
}
function updateArrows(dt){
  for (const a of ARROWS){ if (!a.live) continue;
    const tgt = a.to || G.S, tx = tgt.x + (a.hit ? 0 : a.ox), ty = tgt.y + (a.hit ? 0 : a.oy);
    const dist = Math.hypot(tx - a.x0, ty - a.y0), dur = Math.max(.35, dist/COMBAT.arrowSpeed);
    a.t += dt/dur;
    if (a.t >= 1){ a.live = false; a.m.visible = false; if (a.hit) land(a); else { splash(tx, ty, 1); sfx('plop', {x:tx, y:ty}); } continue; }
    const k = a.t, h = 18 + Math.sin(k*Math.PI)*dist*.28, x = a.x0 + (tx - a.x0)*k, y = a.y0 + (ty - a.y0)*k;
    const k2 = Math.min(1, k + .02), h2 = 18 + Math.sin(k2*Math.PI)*dist*.28;
    a.m.position.set(x, h, y);
    a.m.lookAt(a.x0 + (tx - a.x0)*k2, h2, a.y0 + (ty - a.y0)*k2); a.m.rotateY(Math.PI/2);
  }
}
function land(a){
  const tg = a.to || G.S; spark(tg.x, tg.y); sfx(a.to ? 'thud' : 'hurt', tg);
  if (a.to && a.chain){ dismast(a.to); return; }
  if (a.to){ const e = a.to; if (e.dead) return; if (!soak(e, a.dmg, a.from ? a.from.x : G.S.x, a.from ? a.from.y : G.S.y)) e.hull -= a.dmg; e.hitT = .25; e.quiet = 0; if (a.fire) e.burnT = FIRE_ARROWS.burnSeconds; e.kick = Math.min(.12, (e.kick || 0) + .5*a.dmg/e.spec.len);
    if (!a.from && side(e) !== 'pirate' && !(e.fort && !e.city)) crime(e); // you shot a merchant, a navy ship or a city's fort
    if (a.from && side(e) === 'pirate' && (side(a.from) === 'navy' || side(a.from) === 'ally')){ e.foe = a.from; startFight(e); } // pirates fight back
    if (e.ally){ if (e.hull < e.spec.hull*.2) allyHome(e); return; } // your ships never sink: badly hurt, they limp home
    if (a.from && side(e) === 'merchant' && side(a.from) === 'pirate') e.scare = a.from;
    if (e.hull <= 0) sinkEnemy(e, !a.from); return; }
  if (G.sheetOpen || G.sinking || G.graceT > 0) return;
  G.S.hull -= a.dmg; G.hurt = 1; if (a.fire) G.burnT = BOSS.burnSeconds;
  // a hit rocks the boat away from the shooter and shakes the view; harder on small boats
  const src = a.from, push = Math.min(10, a.dmg*90/ship().len);
  if (src){ const d = Math.hypot(G.S.x - src.x, G.S.y - src.y) || 1; G.S.x += (G.S.x - src.x)/d*push; G.S.y += (G.S.y - src.y)/d*push; }
  G.kick = Math.min(.25, (G.kick || 0) + push*.012); G.shake = Math.min(1, (G.shake || 0) + .35);
  if (G.S.hull <= 0){ sink(); enemies.forEach(e => { if (e.mode === 'chase') e.mode = 'return'; e.angry = false; e.attacked = false; }); crimeT = 0; }
}

// Ship plans (blueprints): you need them before the shipyard can build that ship.
// Ship plans come in pieces (P54): each camp or fortress gives its piece once (S.pieceFrom). With every piece, take them to the
// Kallisto shipyard to be studied (menus.js / shipyard.js). Pieces for plans you already hold are skipped.
// P71: which ship's plans a fortress holds, so the ladder climbs: the weakest city fortresses hold the penteconter, the stronger ones the quinquereme;
// Kos holds a trireme piece, and Thasos (the hardest of all) a quinquereme piece.
const fortPlan = f => f.owner === 'pirate' ? (f.tier >= 3 ? 7 : PIRATE_PLANS) : f.city ? (f.tier >= 2 ? 7 : 10) : 0;
// What a camp or fortress still holds for you: the ship whose plan piece you'd win there, or 0
export function planReward(f){
  if (!f || !(f.fort || f.named)) return 0; const S = G.S;
  const t = f.named ? f.named.plans : f.camp ? f.camp.plans || 0 : fortPlan(f); if (!t && !hexFort(f)) return 0;
  const from = f.named ? 'ship:' + f.named.name : (f.camp ? 'camp:' : 'fort:') + f.isle.name, held = !t || (S.plans || []).includes(t) || (S.owned || []).includes(t) || ((S.pieces || {})[t] || 0) >= PLANS[t].pieces;
  if (!(held || (S.pieceFrom || []).includes(from))) return t;
  return hexFort(f) && !(S.pieceFrom || []).includes('hex:' + f.isle.name) && !((S.plans || []).includes(12) || (S.owned || []).includes(12) || ((S.pieces || {})[12] || 0) >= PLANS[12].pieces) ? 12 : 0;
}
// P120: once the pirate king is beaten, each of the strongest fortresses holds a piece of the Hexeres's plans
const hexFort = f => !!(f && f.fort && !f.camp && !f.named && f.tier >= 3); /* P124: before the king too, so the Hexeres can fight him */
// A golden scroll of plans floating over every camp and fortress that still holds a piece, so you can spot it from afar
const scrollMat = new T.MeshBasicMaterial({color:'#f3d27a'}), scrollEnd = new T.MeshBasicMaterial({color:'#b5552c'});
function scrollModel(){ const g = new T.Group(), roll = new T.Mesh(new T.CylinderGeometry(7, 7, 34, 14), scrollMat); roll.rotation.z = Math.PI/2; g.add(roll);
  for (const s of [-1, 1]){ const k = new T.Mesh(new T.CylinderGeometry(8.5, 8.5, 3, 14), scrollEnd); k.rotation.z = Math.PI/2; k.position.x = s*17; g.add(k); }
  const sheet = new T.Mesh(new T.PlaneGeometry(30, 18), new T.MeshBasicMaterial({color:'#fbeec8', side:T.DoubleSide})); sheet.position.set(0, -14, 0); g.add(sheet);
  const band = new T.Mesh(new T.PlaneGeometry(22, 2), new T.MeshBasicMaterial({color:'#3f6c94', side:T.DoubleSide})); band.position.set(0, -12, .2); g.add(band);
  return g; }
// P58: clues instead of floating scrolls. For every plan piece still out there: where it is, told from a nearby island.
const DIRS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
function dirFrom(from, to){ const a = Math.atan2(to.y - from.y, to.x - from.x); return DIRS[((Math.round(a/(Math.PI/4)) % 8) + 8) % 8]; }
function clueFor(is){ // "Tinos, north-west of Kallisto": told from the nearest island you know (or Kallisto)
  const known = ISLANDS.filter(o => o !== is && o.name && !o.frame && isExplored(o.x, o.y));
  const ref = known.sort((a, b) => Math.hypot(a.x - is.x, a.y - is.y) - Math.hypot(b.x - is.x, b.y - is.y))[0] || ISLANDS[0];
  return `${is.name}, ${dirFrom(ref, is)} of ${ref.name}`; }
// P70: the camps and fortresses that hold a piece of ship t right now (for a pinned ship: shown on the chart and the quest board)
export const planSources = t => enemies.filter(e => (e.fort || e.named) && !e.dead && planReward(e) === t);
export function planClues(){
  const S = G.S, out = [];
  for (const t of Object.keys(PLANS).map(Number)){ const need = PLANS[t].pieces, have = (S.pieces || {})[t] || 0;
    if ((S.plans || []).includes(t) || (S.owned || []).includes(t) || have >= need) continue;
    const spots = enemies.filter(e => e.fort && planReward(e) === t);
    const clues = []; for (const e of spots){ if (e.camp) clues.push(`Bandit camp on ${clueFor(e.isle)}`); }
    for (const e of spots.filter(e => e.owner === 'pirate')) clues.push(`Pirate fortress on ${clueFor(e.isle)}`);
    if (t === 7 && spots.some(e => e.city)) clues.push('Fortresses of Athens and Sparta, far out at sea');
    out.push({t, have, need, clues}); }
  return out;
}
function updateScrolls(){ return; // (P58: no floating scrolls; clues are in the bag)
  for (const e of enemies){ if (!e.fort) continue; const t = !e.dead && planReward(e), d = t && dist(e, G.S);
    if (t && !e.scroll){ e.scroll = scrollModel(); scene.add(e.scroll); }
    if (!e.scroll) continue; e.scroll.visible = !!t && d < 4000; if (!e.scroll.visible) continue;
    e.scroll.position.set(e.x, (e.camp ? 95 : 220) + Math.sin(G.t*1.6)*6, e.y); e.scroll.rotation.y = G.t*.8; e.scroll.scale.setScalar(1 + Math.min(1.5, d/1500)); } // bigger far away
}
function givePiece(t, from){
  const S = G.S, need = PLANS[t].pieces, have = (S.pieces || {})[t] || 0;
  if ((S.plans || []).includes(t) || (S.owned || []).includes(t) || have >= need || (S.pieceFrom || []).includes(from)) return;
  S.pieces = {...(S.pieces || {}), [t]:have + 1}; S.pieceFrom = [...(S.pieceFrom || []), from]; progress('piece', t);
  const done = have + 1 >= need, name = SHIPS[t].name.toLowerCase();
  setTimeout(() => { toast(done ? `${SHIPS[t].name} plans complete!` : `Plans: ${have + 1} of ${need}`, 3); sfx('fanfare'); }, 2500); save();
}

// ---- loot ----
// ---- P123 wanted posters: one pirate ship at a time has a name and a price on its head. The poster is on the Quests page and the chart.
// It changes when you sink the ship, never by the clock (Nicholas's rule: no daily rewards). Only for warships (bireme and up).
const WANTED = {names:['Drakon the Red', 'Lykos One-Eye', 'Timon the Cruel', 'Phokas Blackbeard', 'Karpos the Rat', 'Myron Ironhand', 'Sosias the Viper', 'Agis the Wolf of Naxos', 'Theron Nine-Lives', 'Bion the Butcher'], base:60, perLv:28, wait:90, paralos:3};
export const wanted = () => enemies.find(e => e.wanted && !e.dead) || null;
export const wantedGold = () => Math.round((WANTED.base + WANTED.perLv*myLevel())/10)*10; /* P124 (Nicholas): the reward grows with your ship's level */
let wantT = 12;
function wantedTick(dt){ wantT -= dt; if (wantT > 0) return; wantT = 4; const S = G.S, now = wanted(); if (now && S.wantedSeen !== (S.wantedN || 0) && !G.dock && !G.sheetOpen && !G.mapOpen){ S.wantedSeen = S.wantedN || 0; toast(`Wanted: ${now.wanted.name}. See the chart`, 4.5); } if (rank() < 2 || now) return;
  const ok = e => !e.dead && !e.fort && !e.named && !e.boss && !e.guard && !e.ally && !e.arena && !e.temp && !e.mother && !e.night && side(e) === 'pirate' && e.spec.len >= 70, far = e => Math.hypot(e.x - S.x, e.y - S.y);
  let list = enemies.filter(e => ok(e) && e.spec.len >= 130 && far(e) > 1200); if (!list.length) list = enemies.filter(e => ok(e) && far(e) > 1200); if (!list.length) return;
  list.sort((a, b) => far(a) - far(b)); const e = list[Math.floor(Math.random()*Math.min(5, list.length))], n = S.wantedN || 0;
  e.wanted = {name:WANTED.names[n % WANTED.names.length], gold:wantedGold()}; }
function wantedSunk(e, byPlayer){ const w = e.wanted; e.wanted = null; if (!byPlayer) return; wantT = WANTED.wait;
  G.S.gold += w.gold; G.S.wantedN = (G.S.wantedN || 0) + 1; stat('wanted'); if (G.S.wantedN >= WANTED.paralos) setTimeout(() => givePiece(13, 'wanted'), 5200); /* P124: the harbor masters' thanks: the Paralos's plans */ G.hitStop = Math.max(G.hitStop || 0, .32); setTimeout(() => { toast(`${w.name} is sunk. Bounty +${w.gold}`, 4.5); sfx('coin'); }, 2600); }
const LOOT = [];
function sinkEnemy(e, byPlayer){
  if (e.leader && !byPlayer){ e.hull = Math.max(1, e.hull); return; } // P143: only you can beat a leader
  if (e.ally){ allyHome(e); return; }
  if (e.wanted) wantedSunk(e, byPlayer);
  if (byPlayer) progress('sink', e.kind);
  if (byPlayer && (e.fort || e.named || (e.spec && e.spec.len >= 135))){ G.hitStop = e.fort && !e.camp ? .5 : .32; G.shake = Math.max(G.shake || 0, e.fort ? .8 : .55); } /* P121 */
  // P65: the voyage log, and a won fortress or camp uncovers the land around it (you stepped ashore and looked around)
  if (byPlayer){ if (e.camp) stat('camps'); else if (e.fort) stat('forts'); else { stat('sunk'); stat(side(e) === 'navy' ? 'navy' : side(e) === 'merchant' ? 'merchants' : 'pirates'); } if (e.fort) reveal(e.x, e.y, e.camp ? REVEAL.camp : REVEAL.fort); }
  if (e.court) courtSunk(e, byPlayer); // P143
  const color = byPlayer && !e.fort ? rollColor() : null;
  if (byPlayer && e.fort && e.owner === 'pirate') progress('fort');
  if (byPlayer && e.fort && !e.camp && fortPlan(e)) givePiece(fortPlan(e), 'fort:' + e.isle.name);
  if (byPlayer && hexFort(e)) givePiece(12, 'hex:' + e.isle.name);
  if (byPlayer && e.fort && !e.camp && e.isle) setTimeout(() => chartPiece(e.isle.name), 2500);
  if (byPlayer && e.named){ givePiece(e.named.plans, 'ship:' + e.named.name); shipDeed(e.named.name); }
  if (e.camp){ const S = G.S; if (byPlayer || !e.camp.back) S.camps = [...new Set([...(S.camps || []), e.isle.name])]; if (byPlayer) progress('camp', e.isle.name); if (e.camp.plans) givePiece(e.camp.plans, 'camp:' + e.isle.name); }
  if (e.boss){ shipDeed('Polycrates'); bossDown(e); }
  const w = G.S.war; let council = false; // a war contract from a fortress
  if (byPlayer && w && w.got < w.n && e.city === w.foe && (w.t === 'fort' ? e.fort && (!w.target || (e.isle && e.isle.name === w.target)) : side(e) === 'navy')){ w.got++; council = w.t === 'fort';
    setTimeout(() => toast(w.got >= w.n ? 'Contract done!' : `Contract: ${w.got} of ${w.n}`, 2.5), 1800); }
  // the other city pays a bounty for each enemy warship you sink
  if (byPlayer && side(e) === 'navy'){ const pay = rival(e.city); G.S.gold += ISLES.bounty; setTimeout(() => toast(`Bounty +${ISLES.bounty}`.replace('an Spartan', 'a Spartan'), 3.5), 3600); }
  /* P138 (war patch: "A fort you clear is yours"): a fortress you knock down stays down and is your land, unless it counted for a war
     contract you hold: then the ally takes it over as in v1.0 (hold the bay, flip(), the fortress is rebuilt for them) */
  if (byPlayer && e.fort && !e.camp && !council) holdFort(e);
  e.dead = true; e.respawn = e.camp ? e.camp.back || 1e9 : (e.mother && campDone(e.isle)) ? 1e9 : e.fort ? (e.held ? 1e9 : FORTS.rebuild) : e.named ? ((G.S.pieceFrom || []).includes('ship:' + e.named.name) ? 1e9 : COMBAT.respawn*4) : COMBAT.respawn; e.mode = 'patrol'; e.sinkT = 0; e.sinkSide = Math.random() < .5 ? 1 : -1;
  if (e.camp) e.guards.forEach(g => { if (g.dead) g.respawn = e.camp.back || 1e9; }); // P84: the new camps come back, with their boats
  if (!e.fort) startSink(e.x, e.y, e.spec.len);
  const [g0, g1] = e.spec.gold, gold = g0 + Math.floor(Math.random()*(g1 - g0 + 1));
  const crate = new T.Group();
  const box = mesh(new T.BoxGeometry(12, 9, 12), '#9b6b3a'); box.position.y = 2; crate.add(box);
  const band = mesh(new T.BoxGeometry(12.6, 2, 12.6), '#5a3518'); band.position.y = 3; crate.add(band);
  const coins = mesh(new T.CylinderGeometry(4.5, 5, 3, 8), '#e3ad48'); coins.position.y = 7.5; crate.add(coins);
  scene.add(crate);
  const at = e.fort ? e.sea : e; // a fort's treasury floats out in front of it
  sfx('crash', e);
  if (e.fort) crate.scale.setScalar(1.8);
  // a merchant's cargo spills out with it: a few of its trade goods
  const goods = side(e) === 'merchant' ? {k:['wine', 'oil', 'pottery', 'obsidian'][Math.floor(Math.random()*4)], n:4 + Math.floor(Math.random()*7)} : null;
  LOOT.push({x:at.x, y:at.y, gold, wood:e.spec.wood, bronze:e.spec.bronze || 0, iron:e.spec.iron || 0, linen:e.spec.linen || 0, fill:e.fort ? FILL[e.camp ? 'camp' : 'fort'] : null, color, goods, life:COMBAT.lootLife*(e.fort ? 2 : 1), obj:crate});
  if (e.camp){ toast('Camp burned!', 4.5); e.angry = false; return; }
  if (e.fort){ toast('The fortress falls!', 5.5); e.angry = false;
    /* P123: the fall is a show: dust and stone chips burst along the walls for two seconds, the wall crashes twice more, then your crew cheers */
    const r = 70*(e.site ? e.site.s : 1); for (let k = 0; k < 9; k++) setTimeout(() => { const a = Math.random()*6.28, d = Math.random()*r; puff(e.x + Math.cos(a)*d, e.y + Math.sin(a)*d, k % 3 === 0, 10, (e.baseY || 0) + 25 + Math.random()*50, 5.5); if (k === 2 || k === 5){ sfx('crash', e); G.shake = Math.max(G.shake || 0, .45); } }, 200 + k*230);
    if (byPlayer) setTimeout(() => sfx('crowd'), 2300); return; }
}
function updateLoot(dt){
  const S = G.S;
  for (let i=LOOT.length-1;i>=0;i--){ const l = LOOT[i]; l.life -= dt;
    l.obj.position.set(l.x, waveAt(l.x, l.y, G.t) - Math.max(0, 5 - l.life)*3, l.y); l.obj.rotation.y += dt*.6;
    if (Math.hypot(S.x - l.x, S.y - l.y) < COMBAT.lootRange && !G.sheetOpen){
      // the wreck's timber patches your hull first, but only up to a field repair: a full repair needs a dry dock.
      // What's left over (and any bronze) goes aboard, as much as there's room for.
      // P84: a fortress's treasury or a camp's stores nearly fill your hold (FILL is the share of the free room for each supply)
      if (l.fill) for (const k of ['wood', 'bronze', 'iron', 'linen']) l[k] = Math.max(l[k] || 0, Math.round(room(k)*l.fill[k]));
      const ph = TUNING.plankHull, cap = ship().hull*COMBAT.patchTo, need = Math.ceil(Math.max(0, cap - S.hull)/ph), patch = Math.min(need, l.wood), wood = putAboard('wood', l.wood - patch), bronze = putAboard('bronze', l.bronze), iron = putAboard('iron', l.iron), linen = putAboard('linen', l.linen || 0); if (iron) stat('iron', iron); if (linen) popLater('linen', 'linen', linen);
      // a color from the wreck: paint pots or a bolt of dyed sailcloth among the loot
      if (l.color && unlockColor(l.color.kind, l.color.v)){ const c = l.color; setTimeout(() => { sfx('fanfare'); toast(`New ${c.kind === 'paint' ? 'hull color' : 'sail'}: ${colorName(c.kind, c.v)}!`, 4); }, 900); }
      S.hull = Math.max(S.hull, Math.min(cap, S.hull + patch*ph)); S.gold += l.gold; l.life = 0;
      if (l.goods){ const ln = putAboard('linen', 2 + Math.floor(Math.random()*3)); if (ln) popLater('linen', 'linen', ln); } // merchants carry sailcloth
      if (l.goods){ const n = putAboard(l.goods.k, l.goods.n); if (n) setTimeout(() => toast(`+${n} ${l.goods.k === 'oil' ? 'olive oil' : l.goods.k}`, 2.6), 4500); }
      popLater('gold', 'coin', l.gold); if (wood) popLater('wood', 'wood', wood); if (bronze) popLater('bronze', 'bronze', bronze); if (iron) popLater('iron', 'iron', iron); if (l.goods) popLater('goods', l.goods.k, l.goods.n); // P93: each '+n' pops up as its number starts climbing (ui.js tally)
      save();
    }
    if (l.life <= 0){ scene.remove(l.obj); LOOT.splice(i, 1); }
  }
}

// ---- collisions: ships bump and push apart. Your bow into a ship at speed is a ram hit ----
// Each ship is five circles along its length, stern to bow, a little wider than its beam.
const circles = (x, y, a, len) => [-.4, -.2, 0, .2, .4].map(k => [x + Math.cos(a)*len*k, y + Math.sin(a)*len*k]);
function collide(){
  if (G.dock || G.sinking) return;
  const S = G.S, sh = ship(), pr = sh.beam*.55, mP = sh.len*sh.beam;
  for (const e of enemies){ if (e.dead || e.fort || e.ally) continue; // your own ships just slide past
    const fdt = G.dt || 1/60; e.ramT = Math.max(0, (e.ramT || 0) - fdt); e.bumpT = Math.max(0, (e.bumpT || 0) - fdt); // P84: real time, so a lower frame rate doesn't slow them
    const reach = (sh.len + e.spec.len)/2 + 20; if (Math.abs(e.x - S.x) > reach || Math.abs(e.y - S.y) > reach) continue;
    const mine = circles(S.x, S.y, S.a, sh.len), theirs = circles(e.x, e.y, e.a, e.spec.len), er = e.spec.beam*.55;
    let hit = null;
    mine.forEach(([ax, ay], i) => theirs.forEach(([bx, by]) => { const d = Math.hypot(bx - ax, by - ay); if (d < pr + er && (!hit || d < hit.d)) hit = {d, ax, ay, bx, by, i}; }));
    if (!hit) continue;
    // push apart; the bigger ship moves less
    const d = hit.d || 1, nx = (hit.bx - hit.ax)/d, ny = (hit.by - hit.ay)/d, over = pr + er - d, mE = e.spec.len*e.spec.beam, kP = mE/(mP + mE);
    S.x -= nx*over*kP; S.y -= ny*over*kP; e.x += nx*over*(1 - kP); e.y += ny*over*(1 - kP); pushOut(S, sh.beam*.6, true); pushOut(e, e.spec.beam*.6, true);
    const into = Math.cos(S.a)*nx + Math.sin(S.a)*ny, fast = G.v/sh.speed;
    const mass = Math.max(.6, Math.min(1.8, Math.sqrt(mP/mE)));
    if (hit.i >= 3 && into > .6 && fast > RAM.minSpeed && !e.ramT){ e.ramT = RAM.cooldown; shove(e, nx, ny, G.v*.9*mass); ramHit(e, ramSpeedK(fast)*into*mass); G.v *= .45 + .35*(1 - kP); e.v *= .25; }
    else if (!e.bumpT && G.v > 20){ e.bumpT = .8; sfx('bump', e); shove(e, nx, ny, G.v*.4*mass); G.kick = Math.min(.25, (G.kick || 0) + .06); G.shake = Math.min(1, (G.shake || 0) + .25); G.v *= .6; e.v *= .6; }
  }
}
// P83: the ram hurts by how fast you hit. Damage grows with the square of your speed (half speed is a quarter of the damage),
// and going faster than her top speed (with the wind behind you, or rowing hard) hits harder still, up to 2x.
export function ramSpeedK(fast){ return Math.min(2, Math.max(0, fast)**2); }
// A hit pushes the other ship sideways and swings it round a little; the push fades over a second or two (see steer()).
function shove(e, nx, ny, v){ e.shx = (e.shx || 0) + nx*v; e.shy = (e.shy || 0) + ny*v; e.spin = (Math.random() < .5 ? -1 : 1)*Math.min(.9, v/150); e.heel = Math.max(-.3, Math.min(.3, (e.heel || 0) + (Math.random() - .5)*.4)); }
// A head-on hit. With a ram it hurts them a lot and you a little; without one, both ships take the same small knock.
function ramHit(e, k){
  const S = G.S, r = ramDmg()*(blessing().ram || 1), dmg = Math.max(1, Math.round((r || RAM.bump)*k)), self = r ? Math.round(1 + dmg*.04) : dmg;
  e.hull -= dmg; e.hitT = .3; e.kick = .18; sfx('ram', e);
  S.hull -= self; G.hurt = 1; G.kick = Math.min(.25, (G.kick || 0) + .15); G.shake = 1;
  G.pops = [...(G.pops || []), {t:G.t, txt:`-${dmg}`, x:e.x, y:e.y, c:'#f2a093'}];
  if (side(e) !== 'pirate') crime(e); else startFight(e);
  if (!S.ramTip){ S.ramTip = true; toast(r ? 'Rammed! The faster you hit, the harder' : 'Bump! Buy a ram at Kallisto', 2.8); }
  if (e.hull <= 0) sinkEnemy(e, true);
  if (S.hull <= 0){ sink(); enemies.forEach(o => { if (o.mode === 'chase') o.mode = 'return'; o.angry = false; o.attacked = false; }); crimeT = 0; }
}

// ---- taking islands ----
// An island changes hands only after a siege: knock down its fortress, sink its guard ships, then hold the bay in front of it
// with no enemy ships around. Then it raises the other city's flag and that city pays you. The fortress is rebuilt for its
// new owner. Enemy fleets can take an island on their own only while its fortress lies in ruins.
export const capture = {is:null, p:0, msg:'', to:null};
function flip(is, c, byPlayer){
  is.city = c; is.take = is.aiTake = 0; if (G.S.warOwn) delete G.S.warOwn[is.name]; /* P141 */
  if (is.patrol) is.patrol.respawn = Math.min(is.patrol.respawn, ISLES.guardBack);
  const f = is.fort;
  if (f && f.owner !== 'pirate'){ f.owner = c; f.spec = fortSpec(c, f.tier); f.city = c; f.dead = false; f.sinkT = 0; f.hull = f.spec.hull*.5; f.angry = false; f.quiet = 0; buildEnemy(f);
    for (const gd of f.guards) gd.respawn = Math.min(gd.respawn, ISLES.guardBack*2); }
  enemies.forEach(o => { if (o.goal === is) o.goal = null; });
  if (byPlayer){ G.S.gold += ISLES.reward; sfx('fanfare'); toast(`${is.name} taken! +${ISLES.reward}`, 5); }
  else if (dist(is, G.S) < 4000) toast(`${cityName(c)} has taken ${is.name}.`, 3.5);
  save();
}
// ---- free ports: take a pirate fortress (knock it down, sink its guards, hold the bay) and it becomes yours ----
// It stops shooting, flies your colors, and its dock opens a market with cheaper goods, cheap timber and purple dye.
export function freePort(f, quiet){
  f.owner = 'you'; f.city = null; f.spec = {...fortSpec('pirate', f.tier), name:`${f.isle.name} free port`, side:'own'}; f.dead = false; f.sinkT = 0; f.hull = f.spec.hull; f.angry = false;
  for (const gd of f.guards){ gd.dead = true; gd.respawn = 1e9; gd.obj.visible = false; }
  buildEnemy(f);
  if (!HARBORS.some(h => h.fort === f)){ const dx = Math.cos(f.a), dy = Math.sin(f.a), pier = {x:f.shore.x - dx*12, y:f.shore.y - dy*12, dx, dy}; // P68: the free port's pier starts at the fortress's jetty
    HARBORS.push({is:f.isle, pier, dock:{x:pier.x + dx*(PIER_LEN + 30), y:pier.y + dy*(PIER_LEN + 30)}, prices:{sardine:FREEPORT.fish, tuna:FREEPORT.fish, swordfish:FREEPORT.fish}, free:true, fort:f}); }
  const S = G.S; S.freePorts = [...new Set([...(S.freePorts || []), f.isle.name])];
  if (!quiet){ S.gold += ISLES.reward; sfx('fanfare'); toast(`${f.isle.name}: your free port!`, 6); save(); }
}
for (const e of enemies) if (e.fort && e.owner === 'pirate' && (G.S.freePorts || []).includes(e.isle.name)) freePort(e, true);
// ---- P138 (war patch, stage 1): one and done. A fortress you clear (city or pirate) never rises again: no rebuild, its guard ships
// and the island's patrol never come back (heldAway keeps them down while it lies in ruins, for good now), its no-go waters and
// warnings end with it (they only count standing fortresses), no one takes the island from you, and it is yours on the war map.
// A pirate one can still be made a free port as in v1.0 (sink its guards, hold the bay: updateFreePorts).
function holdFort(f){ f.held = true; f.respawn = 1e9; hold(f.isle.name); f.isle.take = f.isle.aiTake = 0; revealArea(f.isle); save(); setTimeout(() => ownFort(f), 6000); } // P139: its whole area shows on the chart
// P140 (war patch step 2): a fortress you hold stands again under your flag, with a landing at its jetty, so you can dock there and
// found a city. Only 3 of the 18 fortress islands had a harbor of their own. Like a free port, but no free-port market.
function ownFort(f){ if (f.owner === 'you') return;
  f.owner = 'you'; f.city = null; f.spec = {...fortSpec('pirate', f.tier), name:`${f.isle.name} fortress`, side:'own'}; f.dead = false; f.sinkT = 0; f.hull = f.spec.hull; f.angry = false; f.trespass = false;
  for (const g of [...f.guards, f.isle.patrol]) if (g && g.isle === f.isle && !g.named){ g.dead = true; g.respawn = 1e9; if (g.obj) g.obj.visible = false; }
  buildEnemy(f);
  if (!HARBORS.some(h => h.is === f.isle) && f.shore){ const dx = Math.cos(f.a), dy = Math.sin(f.a), pier = {x:f.shore.x - dx*12, y:f.shore.y - dy*12, dx, dy};
    HARBORS.push({is:f.isle, pier, dock:{x:pier.x + dx*(PIER_LEN + 30), y:pier.y + dy*(PIER_LEN + 30)}, prices:{sardine:1, tuna:1, swordfish:1}, landing:true, fort:f}); } }
// loading: the fortresses you hold lie in ruins with their guards and patrol gone (which guards were still afloat is not saved)
for (const f of enemies) if (f.fort && !f.camp && f.owner !== 'you' && isHeld(f.isle.name)){ Object.assign(f, {held:true, dead:true, respawn:1e9, sinkT:99, hull:0, angry:false});
  for (const g of [...f.guards, f.isle.patrol]) if (g && g.isle === f.isle && !g.named) Object.assign(g, {dead:true, respawn:1e9, sinkT:99, angry:false}); ownFort(f); }
function updateFreePorts(dt){
  for (const f of enemies){
    if (!f.fort || f.owner !== 'pirate' || !f.dead) continue;
    const is = f.isle, near = dist(is, G.S) - is.r < ISLES.takeRange && !G.dock && !G.sheetOpen, left = f.guards.filter(g => !g.dead).length;
    if (left){ is.take = 0; if (near) Object.assign(capture, {is, p:0, to:null, msg:`Sink the pirate guard ships · ${left} left`}); continue; }
    const contested = enemies.some(o => !o.dead && !o.fort && hostile(o) && dist(o, G.S) < 650);
    is.take = near && !contested ? (is.take || 0) + dt : near ? is.take || 0 : 0;
    if (near) Object.assign(capture, {is, p:is.take/ISLES.takeSeconds, to:null, msg:contested ? 'Drive off the pirates to take the fortress' : `Taking ${is.name} as your free port`});
    if (is.take >= ISLES.takeSeconds){ is.take = 0; freePort(f); }
  }
}
// The war council: a friendly city fortress you're close to.
function nearCouncil(){
  if (G.sheetOpen || G.dock || G.sinking) return null;
  return enemies.find(f => f.fort && f.city && !f.dead && !hostile(f) && !leaderDown(f.city) && !(G.hunted || {})[f.city] && dist(f, G.S) - (f.reach || 0) < 520) || null;
}
const defenders = is => [is.patrol, ...(is.fort ? is.fort.guards : [])].filter(e => e && !e.dead && e.city === is.city);
function updateIslands(dt){
  capture.is = null;
  for (const is of ISLANDS){
    if (is.capital || !is.city || (!is.fort && !is.patrol) || (is.fort && is.fort.held)) continue; /* P138: nobody takes an island you hold */
    const f = is.fort, to = rival(is.city), near = dist(is, G.S) - is.r < ISLES.takeRange && !G.dock && !G.sheetOpen;
    if (f && !f.dead){ is.take = is.aiTake = 0; continue; }
    const left = defenders(is).length;
    if (left){ is.take = is.aiTake = 0; if (near && f) Object.assign(capture, {is, p:0, to, msg:`Sink ${is.name}'s guard ships · ${left} left`}); continue; }
    const contested = enemies.some(o => !o.dead && !o.fort && hostile(o) && dist(o, G.S) < 650);
    is.take = near && !contested ? (is.take || 0) + dt : near ? is.take || 0 : Math.max(0, (is.take || 0) - dt);
    if (near) Object.assign(capture, {is, p:is.take/ISLES.takeSeconds, to, msg:contested ? `Drive off the enemy ships to take ${is.name}` : `Taking ${is.name} for ${cityName(to)}`});
    if (is.take >= ISLES.takeSeconds){ flip(is, to, true); continue; }
    const enemyNear = enemies.some(o => !o.dead && side(o) === 'navy' && o.city === to && dist(o, is) - is.r < ISLES.aiRange);
    is.aiTake = enemyNear ? (is.aiTake || 0) + dt : 0;
    if (is.aiTake >= ISLES.aiSeconds) flip(is, to, false);
  }
}

// ---- the player's crew ----
let pCool = 0, volleyT = 0;
export const combatState = {target:null, threat:false};
// Your crew only shoots at ships that are hostile. Peaceful ships need the Raid button first.
// P85: range can be a number or a function of the target (your arrows reach further at a fortress or camp)
function nearestShip(range, ok){ let best = null, bd = Infinity;
  for (const e of enemies){ if (e.dead || !ok(e)) continue; const d = dist(e, G.S) - (e.reach || 0), lim = typeof range === 'function' ? range(e) : range; if (d < lim && d < bd){ bd = d; best = e; } } return best; }
// P85: how far a ship's arrows fly, by its length; yours reach further at fortresses and camps
export const rangeOf = spec => COMBAT.range + COMBAT.rangePerLen*Math.max(0, (spec.len || 40) - 40);
const myRange = e => (rangeOf(ship()) + (e && e.fort ? COMBAT.siegeRange : 0))*(e && e.fort && e.farK || 1); // P114: and as far again as the fortress itself reaches
export const rangeK = () => rangeOf(ship())/COMBAT.range; // the aimed powers reach further on a bigger ship too
export const aimRange = k => ABILITIES[k].range*rangeK();
function playerCrew(dt){
  const sh = ship(), tgt = G.dock ? null : nearestShip(myRange, hostile);
  combatState.target = tgt; G.firing = !!tgt;
  combatState.prey = tgt || G.dock || G.sheetOpen ? null : nearestShip(e => myRange(e)*.9, e => !hostile(e) && side(e) !== 'own' && side(e) !== 'ally');
  pCool -= dt; volleyT = Math.max(0, volleyT - dt);
  combatState.side = !tgt || broadside(null, tgt);
  if (tgt && !G.sheetOpen && !G.sinking && pCool <= 0 && combatState.side){ pCool = COMBAT.shotEvery*(.85 + Math.random()*.3); salvo(null, tgt, fighters(), COMBAT.arrowDmg*(blessing().dmg || 1)*arrowK(), 120);
    }
}
// ---- aimed shots (P51): arrow shower, chain shot and catapult are lobbed at a spot on the sea and land a moment later ----
// Each projectile flies in a high arc from your ship to its own landing point, then hurts whatever ship is there when it lands.
const LOBS = [], lobGeo = {ball:new T.SphereGeometry(5, 12, 10), fire:new T.SphereGeometry(9, 14, 12)};
const lobMat = {ball:new T.MeshBasicMaterial({color:'#2c3036'}), fire:new T.MeshBasicMaterial({color:'#ffb347'})};
function lob(kind, x, y, dur, peak, hit){
  const S = G.S, m = kind === 'arrow' ? new T.Mesh(arrowGeo, fireT > 0 ? fireArrowMat : ARROWS[0].m.userData.mat0) : new T.Mesh(lobGeo[kind], lobMat[kind]);
  m.castShadow = false; scene.add(m); LOBS.push({m, x0:S.x, y0:S.y, x, y, t:0, dur, peak, hit, kind});
}
function updateLobs(dt){
  for (let i=LOBS.length-1;i>=0;i--){ const l = LOBS[i]; l.t += dt/l.dur; const k = Math.min(1, l.t);
    const x = l.x0 + (l.x - l.x0)*k, y = l.y0 + (l.y - l.y0)*k, h = 20 + Math.sin(k*Math.PI)*l.peak;
    l.m.position.set(x, h, y);
    if (l.kind === 'arrow'){ const k2 = Math.min(1, k + .02); l.m.lookAt(l.x0 + (l.x - l.x0)*k2, 20 + Math.sin(k2*Math.PI)*l.peak, l.y0 + (l.y - l.y0)*k2); l.m.rotateY(Math.PI/2); }
    else if (l.kind === 'fire'){ l.m.scale.setScalar(1 + .15*Math.sin(G.t*30)); if (Math.random() < .5) puff(x, y, false, 1); }
    if (k < 1) continue;
    scene.remove(l.m); LOBS.splice(i, 1); l.hit(l.x, l.y);
  }
}
// the hostile ships (and forts) a shot landing at (x, y) with radius r hits
// P61: a ship is long and thin, so test against its whole length (a capsule along its heading), not a small circle at its middle
function hitShip(e, x, y, r){ if (e.fort) return Math.hypot(e.x - x, e.y - y) < r + 110;
  const ca = Math.cos(e.a), sa = Math.sin(e.a), dx = x - e.x, dy = y - e.y, along = Math.max(-e.spec.len/2, Math.min(e.spec.len/2, dx*ca + dy*sa));
  return Math.hypot(dx - ca*along, dy - sa*along) < r + e.spec.beam*.6; }
const struck = (x, y, r) => enemies.filter(e => !e.dead && hostile(e) && hitShip(e, x, y, r));
// where a tap (no drag) aims: the target as it is now
// P61: a tap leads the target: it aims where the ship will be when the shot lands (a drag is your own aim)
const tapAim = (flight = 1.7) => { const e = combatState.target; return e ? leadOf(e, flight) : null; };
function clampAim(p, range){ const S = G.S, d = Math.hypot(p.x - S.x, p.y - S.y); return d <= range ? p : {x:S.x + (p.x - S.x)/d*range, y:S.y + (p.y - S.y)/d*range}; }
export const abilityInfo = k => ABILITIES[k];
// P65: where a ship will be when a shot fired now lands
const leadOf = (e, flight) => ({x:e.x + Math.cos(e.a)*(e.v || 0)*flight + (e.shx || 0)*.3, y:e.y + Math.sin(e.a)*(e.v || 0)*flight + (e.shy || 0)*.3});
// P65: for the aiming ring: the ships in reach and where each will be when the shot lands (overlay.js draws a little marker there)
export const aimLeads = k => { const f = powerFlight(k), A = ABILITIES[k]; return enemies.filter(e => !e.dead && !e.fort && hostile(e) && dist(e, G.S) < aimRange(k) + 260).map(e => ({from:e, ...leadOf(e, f)})); };
// P65: accuracy: a shot that would just miss a ship bends onto it. The better the power's level, the further it bends.
function seekShot(p, k){ const f = powerFlight(k), reach = powerSeek(k); let best = null, bd = Infinity;
  for (const e of enemies){ if (e.dead || !hostile(e) || e.fort) continue; const q = leadOf(e, f), d = Math.hypot(q.x - p.x, q.y - p.y) - e.spec.len*.3; if (d < bd){ bd = d; best = q; } }
  if (!best || bd > reach*4) return p; const dx = best.x - p.x, dy = best.y - p.y, d = Math.hypot(dx, dy) || 1, m = Math.min(d, reach); return {x:p.x + dx/d*m, y:p.y + dy/d*m}; }
// Arrow shower: every archer shoots high; the arrows rain down over the circle.
function shower(at){
  if (volleyT > 0 || G.sinking || !at) return false; const A = ABILITIES.shower, p = seekShot(clampAim(at, aimRange('shower')), 'shower'), fl = powerFlight('shower'), rr = powerR('shower');
  volleyT = powerCd('shower')*(blessing().volley || 1);
  const n = fighters()*COMBAT.volleyArrows, dmg = COMBAT.arrowDmg*(blessing().dmg || 1)*arrowK()*showerK(), fire = fireT > 0;
  for (let i=0;i<n;i++){ const a = Math.random()*6.28, r = Math.sqrt(Math.random())*rr;
    setTimeout(() => lob('arrow', p.x + Math.cos(a)*r, p.y + Math.sin(a)*r, fl*(.92 + Math.random()*.16), 230, (x, y) => {
      const hit = struck(x, y, 10); if (!hit.length){ splash(x, y); sfx('plop', {x, y}); return; }
      for (const e of hit){ if (!soak(e, dmg, x, y)) e.hull -= dmg; e.hitT = .25; if (fire) e.burnT = FIRE_ARROWS.burnSeconds; spark(e.x, e.y); sfx('thud', e); if (side(e) !== 'pirate' && !e.bandit) crime(e); else startFight(e); if (e.hull <= 0) sinkEnemy(e, true); } }), i*45); }
  G.kick = Math.min(.25, (G.kick || 0) + .1); G.shake = Math.min(1, (G.shake || 0) + .4); sfx('volley'); return true;
}
function volley(){ shower(tapAim(powerFlight('shower'))); } // a tap with a second finger or the old shortcut: at the target as it is now
// Chain shot: two iron balls on a chain; a ship where they land loses its sail.
function chainAt(at){
  if (!lvl('chain') || chainCd > 0 || G.sinking || !at) return false; const A = ABILITIES.chain, p = seekShot(clampAim(at, aimRange('chain')), 'chain');
  chainCd = powerCd('chain'); sfx('volley');
  for (const o of [-1, 1]) lob('ball', p.x + o*10, p.y, powerFlight('chain'), 45, // P82 (Nicholas): a low, flat shot, not a high lob
    (x, y) => { const hit = struck(x, y, powerR('chain')).filter(e => !e.fort); if (!hit.length){ splash(x, y); sfx('plop', {x, y}); } hit.forEach(dismast); });
  return true;
}
// Catapult (bireme and bigger): a ball of fire thrown very high; big damage where it lands, and it sets ships alight.
function catapultAt(at){
  if (!lvl('catapult') || cataCd > 0 || G.sinking || !at) return false; const A = ABILITIES.catapult, p = seekShot(clampAim(at, aimRange('catapult')), 'catapult');
  cataCd = powerCd('catapult'); sfx('horn'); G.shake = Math.min(1, (G.shake || 0) + .5);
  lob('fire', p.x, p.y, powerFlight('catapult'), 420, (x, y) => { const hit = struck(x, y, powerR('catapult')); puff(x, y, false, 8); sfx('crash', {x, y});
    for (const e of hit){ if (!soak(e, A.dmg(lvl('catapult')), x, y)) e.hull -= A.dmg(lvl('catapult')); e.burnT = FIRE_ARROWS.burnSeconds*1.5; e.hitT = .3; e.kick = .2; if (side(e) !== 'pirate' && !e.bandit) crime(e); else startFight(e); if (e.hull <= 0) sinkEnemy(e, true); } });
  return true;
}
// called by the ability bar (input on the buttons): kind, and the spot on the sea (or null for a tap)
// P92 (Nicholas): these work on the touch itself, not on 'click', which a phone skips while another finger is down (steering)
const press = (el, fn) => { let at = 0; el.addEventListener('pointerdown', e => { if (el.disabled) return; e.preventDefault(); at = performance.now(); fn(); });
  el.addEventListener('click', () => { if (performance.now() - at > 700) fn(); }); }; // (a click still works from the keyboard)
press($('rowBtn'), () => rowNow());
press($('stopBtn'), () => { G.cruise = false; G.dest = null; G.rowT = 0; sfx('dock'); }); // lower the sail: the ship glides to a stop
// The bar's buttons: press, drag onto the sea to aim (a ring shows where it lands), let go to shoot. A tap shoots at the target as it is now.
document.querySelectorAll('.ab[data-ab]').forEach(btn => {
  btn.addEventListener('pointerdown', e => { if (btn.disabled) return; e.preventDefault(); try { btn.setPointerCapture(e.pointerId); } catch(_){}
    G.aimDrag = {k:btn.dataset.ab, id:e.pointerId, sx:e.clientX, sy:e.clientY, moved:false}; });
  btn.addEventListener('pointermove', e => { const d = G.aimDrag; if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 18) d.moved = true;
    const A = ABILITIES[d.k]; if (!d.moved || !A.range) return;
    const p = screenToSea(e.clientX, e.clientY); if (p) G.aim = {k:d.k, ...clampAim(p, aimRange(d.k)), r:powerR(d.k), range:aimRange(d.k)}; });
  const end = e => { const d = G.aimDrag; if (!d || d.id !== e.pointerId) return; const at = G.aim; G.aimDrag = null; G.aim = null;
    if (e.type !== 'pointercancel') useAbility(d.k, d.moved ? at : null); };
  btn.addEventListener('pointerup', end); btn.addEventListener('pointercancel', end);
});
export function useAbility(kind, at){
  at = at || tapAim(kind === 'fire' ? 1 : powerFlight(kind));
  if (kind === 'shower') return shower(at);
  if (kind === 'chain') return chainAt(at);
  if (kind === 'catapult') return catapultAt(at);
  if (kind === 'fire') return fireUp();
}
// ---- abilities (P50): fire arrows for a few seconds, and chain shot that brings down a ship's sail ----
let fireT = 0, fireCd = 0, chainCd = 0, cataCd = 0;
function fireUp(){ if (!lvl('fire') || fireCd > 0 || fireT > 0 || !combatState.target || G.sinking) return;
  fireT = fireSecs(); fireCd = powerCd('fire'); sfx('horn'); toast('Fire arrows!', 1.2); pCool = 0; }
function dismast(e){ if (e.dead || e.fort) return; const first = !(e.dismastT > 0);
  e.dismastT = ABILITIES.chain.secs(lvl('chain')); e.v *= .4; sfx('crash', e); spark(e.x, e.y);
  (e.obj.userData.sails || []).forEach(s => s.visible = false);
  if (first) toast('Dismasted!', 2.2); }
function updateAbilities(dt){
  fireT = Math.max(0, fireT - dt); fireCd = Math.max(0, fireCd - dt); chainCd = Math.max(0, chainCd - dt); cataCd = Math.max(0, cataCd - dt); updateLobs(dt);
  for (const e of enemies) if (e.dismastT > 0 && (e.dismastT -= dt) <= 0) (e.obj.userData.sails || []).forEach(s => s.visible = true);
}

document.addEventListener('volley', volley); // a tap with a second finger, or a double tap on your own ship (input.js)
// (P54: capturing ships was removed. New ships only come from plans studied and built at Kallisto; ships captured before stay yours.)

// Raid: attack the nearest merchant or navy ship on purpose. Your crew opens fire, and any navy ship watching will come for you.
$('raidBtn').addEventListener('click', () => {
  const e = combatState.prey; if (!e) return;
  crime(e); pCool = 0; sfx('horn');
  if (!G.S.raidTip){ G.S.raidTip = true; toast('Navy ships that see it will chase you', 5); }
});
addEventListener('keydown', e => { if (e.code === 'Space' && !G.fish && !G.sheetOpen && !G.mapOpen){ e.preventDefault(); volley(); } });

// Called every frame.
// P82 (Nicholas): the night is more dangerous. As it falls, a pack of night raiders comes out after you if you're at sea
// beyond the Shallows: more ships than by day, and bigger and tougher ones. At dawn the ones not fighting you slip away.
let nightOn = false;
const NIGHT_PACK = () => rank() < 1 ? ['dinghy', 'skiff'] : rank() < 2 ? ['skiff', 'skiff', 'dinghy'] : rank() < 3 ? ['galley', 'skiff', 'skiff'] : ['galley', 'galley', 'skiff'];
function nightRaiders(){
  const n = TOD.night || 0, S = G.S;
  if (!nightOn && n > .6){ nightOn = true;
    // P92: a smaller pack in the Shallows too (not close to Kallisto): one or two little boats
    const shallows = zoneAt(S.x, S.y) === 0, pack = shallows ? (Math.hypot(S.x - HOME.x, S.y - HOME.y) > 1700 ? (rank() < 1 ? ['dinghy'] : ['dinghy', 'dinghy']) : []) : NIGHT_PACK();
    if (!G.dock && !G.sinking && !bossOn()) pack.forEach((k, i) => { const a = S.a + Math.PI + (i - 1)*.7 + (Math.random() - .5)*.4, r = 1150 + Math.random()*300, base = ENEMIES[k];
      bossShip(k, {x:S.x + Math.cos(a)*r, y:S.y + Math.sin(a)*r}, {night:true, spec:{leash:2600, sight:1300, hull:Math.round(base.hull*1.3), dmg:base.dmg*1.25}}); }); }
  if (nightOn && n < .3) nightOn = false;
  if (n < .3) for (let i = enemies.length - 1; i >= 0; i--){ const e = enemies[i]; if (!e.night || e.dead || e.mode === 'chase') continue;
    if (dist(e, S) > 1600){ scene.remove(e.obj); enemies.splice(i, 1); } else if (!e.leaving){ e.leaving = true; e.mode = 'return'; e.home = {x:e.x + (e.x - S.x)*8, y:e.y + (e.y - S.y)*8}; } }
}
const bossOn = () => enemies.some(e => e.boss && !e.dead && dist(e, G.S) < 3000);
export function updateCombat(dt){
  nightRaiders(); growFar(dt); waters(dt); wantedTick(dt);
  realizeNear();
  updateAbilities(dt); syncAllies(); updateScrolls(); updateLair(dt);
  for (const e of enemies){
    if (e.fort){ // forts don't float: they crumble when they fall and rise again when rebuilt
      if (e.dead){ e.sinkT += dt; e.respawn -= dt;
        if (e.camp){ e.obj.position.y = e.baseY - Math.min(32, e.sinkT*5); e.obj.visible = e.sinkT < 7; } // P92: a burnt camp sinks into its island and is gone, never down into the sea beside it
        else e.obj.position.y = e.baseY - Math.min(70 + e.baseY, e.sinkT*10);
        if (e.respawn <= 0){ respawn(e); e.obj.position.y = e.baseY; } }
      else { think(e, dt); const d = dist(e, G.S); if (d < 150){ G.S.x = e.x + (G.S.x - e.x)/d*150; G.S.y = e.y + (G.S.y - e.y)/d*150; } } // the walls are solid
      e.hitT = Math.max(0, (e.hitT || 0) - dt);
      if (e.camp && !e.dead && e.obj.userData.archers && dist(e, G.S) < 1400){ const u = e.obj.userData, th = Math.atan2(G.S.y - e.y, G.S.x - e.x);
        for (const p of u.archers){ p.userData.kick = Math.max(0, (p.userData.kick || 0) - dt*2.5); p.rotation.y = hostile(e) ? e.a - th : 0; p.rotation.z = .35*p.userData.kick; }
        u.flames.forEach((f, i) => f.scale.set(1, .85 + .25*Math.sin(G.t*9 + i*2), 1)); }
      updateFire(e.fire, dist(e, G.S) < 2800 && (!e.dead || e.sinkT < 8) ? Math.max(burn(e.hull, e.spec.hull), e.burnT > 0 && !e.dead ? .6 : 0) : 0, G.t);
      if (e.towers) for (const tw of e.towers){ tw.hitT = Math.max(0, (tw.hitT || 0) - dt); updateFire(tw.fire, !e.dead && tw.hp <= 0 && dist(e, G.S) < 2800 ? .55 : 0, G.t); } // a fallen tower burns
      if (e.camp && e.obj.userData.archers) campBandits(e);
      continue;
    }
    let roll = 0, pitch = 0;
    // P67: a ship too far away to see still sails and thinks, but isn't drawn or animated
    // P84: and it thinks five times a second instead of every frame (the same moves, in bigger steps): less work for the phone
    if (!e.dead && !e.ally && !e.boss && !e.arena && dist(e, G.S) > 5200){ e.farDt = (e.farDt || 0) + dt; if (e.farDt >= .2){ think(e, Math.min(.25, e.farDt)); e.farDt = 0; } e.obj.visible = false; continue; } else if (!e.dead) e.obj.visible = true;
    if (e.dead){ e.sinkT = (e.sinkT || 0) + dt; const p = sinkPose(e.sinkT, e.sinkSide || 1, e.spec.len); e.sinkY = p.depth; roll = p.roll; pitch = p.pitch;
      e.obj.visible = !p.done; if (!heldAway(e)) e.respawn -= dt; if (e.respawn <= 0) respawn(e); if ((e.arena || e.temp) && p.done){ scene.remove(e.obj); enemies.splice(enemies.indexOf(e), 1); continue; } }
    else think(e, dt);
    e.hitT = Math.max(0, (e.hitT || 0) - dt);
    e.kick = Math.max(0, (e.kick || 0) - dt*.4); roll += Math.sin((e.kick || 0)*60)*e.kick + (e.dead ? 0 : e.heel || 0);
    placeOnWaves(e.obj, e.x, e.y, e.a, e.spec.len, G.t, e.sinkY, roll, pitch);
    e.obj.userData.firing = e.mode === 'chase' || e.mode === 'hunt';
    animateShip(e.obj, G.t, e.v);
    updateFire(e.fire, dist(e, G.S) < 2800 && e.sinkY < 60 ? Math.max(burn(e.hull, e.spec.hull), e.burnT > 0 && !e.dead ? .6 : 0) : 0, G.t);
  }
  // ships hit by fire arrows burn for a few seconds; so does your ship after a flaming volley
  for (const e of enemies){ if (!(e.burnT > 0) || e.dead) continue; e.burnT -= dt; if (!soak(e, FIRE_ARROWS.dps(lvl('fire'))*dt)) e.hull -= FIRE_ARROWS.dps(lvl('fire'))*dt; if (e.hull <= 0) sinkEnemy(e, true); }
  if (G.graceT > 0) G.graceT -= dt;
  if (G.burnT > 0 && !G.sinking){ G.burnT -= dt; G.S.hull -= BOSS.burnDps*dt; G.hurt = Math.max(G.hurt || 0, .4); if (G.S.hull <= 0){ G.burnT = 0; sink(); enemies.forEach(o => { if (o.mode === 'chase') o.mode = 'return'; o.angry = false; o.attacked = false; }); crimeT = 0; } }
  // P85: he appears once the chart is whole (and until he is beaten), whatever the story goal
  const gl = goal(); if (!boss.e && chartDone() && !G.S.chapter) spawnBoss();
  if (gl && gl.t === 'boss' && G.S.chapter && !boss.e) progress('boss'); // beaten before the story got there
  if (boss.e && !boss.e.dead){ bossThink(boss.e, dt); G.S.bossHull = Math.ceil(boss.e.hull); }
  for (const e of enemies) if (e.charger && !e.dead) charge(e, dt, e.charger, (e.mode === 'chase' && (!e.leader || (e.angry && !playerSafe(e)))) || e.rushW > 0 || e.rushT > 0, dist(e, G.S), e.hull/e.spec.hull);
  G.boss = boss.e && !boss.e.dead ? {x:boss.e.x, y:boss.e.y} : null;
  // where the current chapter goal is, for the chart and the little map: the pirate fortresses, then the pirate king
  G.goalMarks = gl && gl.t === 'camp' ? enemies.filter(o => o.camp && o.isle.name === gl.kind && !o.dead).map(o => ({x:o.x, y:o.y, label:`${o.isle.name} bandit camp`})) : gl && gl.t === 'fort' ? enemies.filter(o => o.fort && o.owner === 'pirate' && !o.dead).map(o => ({x:o.x, y:o.y, label:'Pirate fortress'})) : gl && gl.t === 'boss' && !chartDone() ? chartForts().filter(o => !chartGot().includes(o.isle.name)).map(o => ({x:o.x, y:o.y, label:'Chart piece'})) : G.boss ? [{...G.boss, label:'The pirate king'}] : [];
  const bb = $('bossBar'), lead = court && court.on && !court.leader.dead ? court.leader : null, big = G.boss && dist(boss.e, G.S) < 1600 ? boss.e : lead, showB = !!big && !G.sheetOpen; bb.hidden = !showB; if (showB){ $('bossHull').style.width = Math.max(0, big.hull/big.spec.hull*100) + '%';
    const nm = big === lead ? `${LEADERS[court.side].name} · ${courtLeft()} ships` : 'Polycrates', nb = $('bossName'); if (nb.textContent !== nm) nb.textContent = nm; bb.classList.toggle('lead', big === lead); /* P143 */
    // P89 (Nicholas: it sat on the power buttons): small, just under the little map, like the fortress line
    const m = document.getElementById('miniEl'), z = G.uik || 1; if (m && m.offsetWidth){ bb.style.left = Math.min(m.offsetLeft + m.offsetWidth/2, innerWidth - 8 - bb.offsetWidth*z/2)/z + 'px'; bb.style.top = (m.offsetTop + m.offsetHeight + 6)/z + 'px'; } }
  playerCrew(dt);
  collide();
  witnesses(dt);
  updateIslands(dt);
  warTick(dt); // P141
  courtTick(dt); // P143
  updateFreePorts(dt);
  updateArrows(dt);
  updateStones(dt);
  updateFx(dt);
  updateLoot(dt);
  updateSinking(dt, G.t);
  G.hurt = Math.max(0, (G.hurt || 0) - dt*2);
  G.hunted = {athens:false, sparta:false}; for (const e of enemies) if (e.angry && !e.dead) G.hunted[e.city] = true;
  combatState.threat = enemies.some(e => !e.dead && hostile(e) && e.mode === 'chase' && dist(e, G.S) < e.spec.sight*1.6);
  // the ability bar shows only in a fight
  // the ability bar shows only in a fight (and while you're aiming one)
  const fight = (!!combatState.target || !!G.aim) && !G.sheetOpen && !G.sinking, canRow = hasSail() && !G.dock && !G.sheetOpen && !G.sinking, cd = (el, left, all) => { const v = Math.round(left > 0 ? left/all*360 : 0); if (el._cd !== v){ el._cd = v; el.style.setProperty('--cd', v + 'deg'); } }; // P84: only touch the page when it changes
  const put = (el, k, v) => { if (el[k] !== v) el[k] = v; }; // P84: only touch the page when something changed
  put($('abilities'), 'hidden', !fight && !canRow);
  const sb = $('stopBtn'); put(sb, 'hidden', !(canRow && G.cruise)); // the anchor: shown while the ship sails on by itself
  const rb = $('rowBtn'); put(rb, 'hidden', !canRow); if (canRow){ put(rb, 'disabled', G.rowCd > 0 && !(G.rowT > 0)); rb.classList.toggle('on', G.rowT > 0); cd(rb, G.rowT > 0 ? 0 : G.rowCd, ROW.cd); }
  for (const id of ['volleyBtn', 'fireBtn', 'chainBtn', 'cataBtn']) if (!fight) put($(id), 'hidden', true); else if (id === 'volleyBtn') put($(id), 'hidden', false);
  if (fight){ const vb = $('volleyBtn'), fb = $('fireBtn'), cb = $('chainBtn'), kb = $('cataBtn');
    vb.disabled = volleyT > 0; cd(vb, volleyT, powerCd('shower')*(blessing().volley || 1));
    fb.hidden = !lvl('fire'); fb.disabled = fireCd > 0 && fireT <= 0; fb.classList.toggle('on', fireT > 0); cd(fb, fireT > 0 ? 0 : fireCd, powerCd('fire'));
    cb.hidden = !lvl('chain'); cb.disabled = chainCd > 0; cd(cb, chainCd, powerCd('chain'));
    kb.hidden = !lvl('catapult') || rank() < 2; kb.disabled = cataCd > 0; cd(kb, cataCd, powerCd('catapult')); }
  const cf = nearCouncil(), cb = $('councilBtn'); if (!G.sheetOpen) G.council = cf; put(cb, 'hidden', !cf || !!combatState.target);
  if (cf) put(cb, 'textContent', `${adj(cf.city)} war council`);
  const prey = combatState.prey, raid = $('raidBtn');
  put(raid, 'hidden', !prey);
  if (prey) put(raid, 'textContent', side(prey) === 'fort' ? `Attack the ${adj(prey.city)} fort` : side(prey) === 'navy' ? `Attack the ${adj(prey.city)} ship` : prey.kind === 'trader' ? 'Raid the trader' : `Raid the ${prey.city ? adj(prey.city) + ' ' : ''}merchant`);
}

// Builder: go straight to him
document.addEventListener('toking', () => { const S = G.S; G.dock = null; if (!boss.e){ S.chapter = 0; S.bossHull = 0; spawnBoss(); } G.lairK = 0; const a = Math.atan2(WORLD*.5 - LAIR.y, WORLD*.5 - LAIR.x); S.x = LAIR.x + Math.cos(a)*800; S.y = LAIR.y + Math.sin(a)*800; S.a = a + Math.PI; G.cam = {x:S.x, y:S.y}; G.v = 0; });

// P105 (Nicholas: the revive 'did not work'): the video worked, but the pirate that sank you waited beside you and sank you again
// within seconds. Now, back afloat, nobody can hurt you for 12 s, and every hostile ship nearby sails home and ignores you for 40 s.
document.addEventListener('revived', () => { G.graceT = 12; combatState.target = null;
  for (const e of enemies){ if (e.dead || dist(e, G.S) > 2500) continue; e.calmT = 40; e.rushT = 0; e.foe = null; if (e.mode === 'chase' || e.mode === 'hunt') e.mode = 'return'; e.angry = false; e.attacked = false; } });

// ---- P107 (Nicholas: it's odd that you always have to choose to fight Athens or Sparta): no-go waters ----
// The water around each city fortress (its stone range) and around the two capitals is closed to you unless you hold a war contract
// from that city. Sail in and you get a few seconds' warning; stay and that city's fortress and nearby warships attack. Leave and
// the fortress calms down after a while; warships forget you as usual. Not in the Shallows, the Arena of Rhodes, or while docked.
export const NOGO = {fort:950, capital:1000, warn:8, cool:20, reach:2600, harbor:80, harborFree:260};
export function noGoZones(){ const z = [];
  // P112: a city's own trading harbor is never inside its no-go waters: the zone stops NOGO.harbor short of the harbor's dock (Milos's harbor moved to its north shore, 960 from the fortress)
  for (const e of enemies) if (e.fort && !e.camp && e.city && !e.dead && !leaderDown(e.city)){ let r = (e.reach || 0) + NOGO.fort*(e.farK || 1); const h = e.isle && e.isle.harbor; if (h) r = Math.min(r, Math.max((e.reach || 0) + 770, Math.hypot(h.dock.x - e.x, h.dock.y - e.y) - NOGO.harbor)); /* never smaller than the war council's reach (520) plus 250, or the warning could never start */ z.push({x:e.x, y:e.y, r, city:e.city, fort:e}); }
  for (const is of ISLANDS) if (is.capital && is.city && !leaderDown(is.city)) z.push({x:is.x, y:is.y, r:is.r + NOGO.capital, city:is.city});
  return z; }
let trespass = null;
const welcome = c => G.S.war && G.S.war.city === c;
export function noGoAt(x, y){ if (zoneAt(x, y) === 0) return null; const A = G.arenaZone; if (A && Math.hypot(x - A.x, y - A.y) < A.r) return null;
  for (const z of noGoZones()) if (Math.hypot(x - z.x, y - z.y) < z.r && !welcome(z.city) && !harborWater(z, x, y)) return z; return null; }
// P137: the water beside a city's own pier is never closed. Milos's pier starts 853 from its fortress and the zone can't shrink below 880
// (the war council's reach), so sailing up to dock counted as trespassing: warning, attack, then "won't let you dock", whoever held Milos.
function harborWater(z, x, y){ const h = z.fort && z.fort.isle && z.fort.isle.harbor; if (!h) return false;
  const p = h.pier, ax = h.dock.x - p.x, ay = h.dock.y - p.y, t = Math.max(0, Math.min(1, ((x - p.x)*ax + (y - p.y)*ay)/(ax*ax + ay*ay || 1)));
  return Math.hypot(x - p.x - ax*t, y - p.y - ay*t) < NOGO.harborFree; }
function waters(dt){
  const S = G.S, z = !G.dock && !G.sinking && G.voyageOn !== false ? noGoAt(S.x, S.y) : null, adjC = c => c === 'athens' ? 'Athenian' : 'Spartan';
  if (z){
    if (!trespass || trespass.city !== z.city) trespass = {city:z.city, t:0, out:0, hit:false, shown:-1};
    const T = trespass; T.out = 0; if (G.sheetOpen || nearCouncil()) return; T.t += dt; // talking at their war council stops the clock
    if ((G.hunted || {})[z.city]) T.hit = true; // already at war with you: nothing to warn about
    if (!T.hit){ const left = Math.ceil(NOGO.warn - T.t); if (left !== T.shown && left > 0){ T.shown = left; if (left === NOGO.warn){ toast(`${adjC(z.city)} waters! Turn back, or get a contract at their war council`, 2.6); sfx('horn'); } else if (left <= 5) toast(`${adjC(z.city)} waters! Turn back: ${left}`, 1.2); } }
    if (!T.hit && T.t >= NOGO.warn){ T.hit = true; stat('trespass');
      for (const e of enemies){ if (e.dead || e.city !== z.city || !(e.fort || side(e) === 'navy') || e.camp || dist(e, S) > NOGO.reach) continue; e.angry = true; e.lost = 0; if (e.fort) e.trespass = true; }
      toast(`${CITIES[z.city].name} attacks!`, 3); sfx('horn'); }
    return; }
  if (!trespass) return;
  const T = trespass; T.out += dt;
  if (!T.hit && T.out > .4){ toast('Back in open water', 1.6); trespass = null; return; }
  if (T.hit && T.out > NOGO.cool){ for (const e of enemies) if (e.trespass){ e.trespass = false; e.angry = false; } trespass = null; }
}
// P139 (Nicholas: "ships don't attack me, the fort does not shoot"): the builder tools' "Raiders attack" switch off makes the whole sea
// peaceful, and it is easy to forget. Say so when the game starts.
setTimeout(() => { if (!G.settings.dev.raiders) toast('Builder tools: "Raiders attack" is off, so nobody fights you. Turn it on in Settings.', 7); }, 5000);

// ---- P141 (war patch step 3): the sides fight each other, sieges of your cities, council missions ----
const SIDE_NAME = {pirate:'The pirates', athens:'Athens', sparta:'Sparta'}, SIDES3 = ['athens', 'sparta', 'pirate'];
const rnd = ([a, b]) => a + Math.random()*(b - a);
const warIsles = () => ISLANDS.filter(is => is.fort && !is.camp && !is.capital);
export const fortsOf = s => warIsles().filter(is => ownerOf(is) === s).length;
// An island changes sides: its fortress stands again for the new owner (its old guard ships are gone). Kept in the save (S.warOwn).
export function setOwner(is, s){
  const f = is.fort;
  if (s === 'pirate'){ is.townCity = is.city || is.townCity; is.city = null; is.pirate = true; } else { is.pirate = false; is.city = s; }
  if (f){ Object.assign(f, {owner:s, city:s === 'pirate' ? null : s, spec:fortSpec(s, f.tier), dead:false, sinkT:0, angry:false, held:false, trespass:false, quiet:0}); f.hull = f.spec.hull; buildEnemy(f);
    for (const g of f.guards){ g.dead = true; g.respawn = 1e9; if (g.obj) g.obj.visible = false; } }
  if (is.patrol && !is.patrol.named){ is.patrol.dead = true; is.patrol.respawn = 1e9; }
  is.take = is.aiTake = 0; enemies.forEach(o => { if (o.goal === is && !o.siege) o.goal = null; });
  G.S.warOwn = {...(G.S.warOwn || {}), [is.name]:s};
}
for (const [n, s] of Object.entries(G.S.warOwn || {})){ const is = ISLANDS.find(i => i.name === n); if (is && SIDES3.includes(s) && !isHeld(n)) setOwner(is, s); }

// a ship that joins a battle (siege attackers, or the ally's ships on a council mission)
function warShip(kind, x, y, extra){ const base = ENEMIES[kind]; if (!base) return null;
  const e = {kind, city:base.city || null, spec:base, x, y, home:{x, y}, a:Math.random()*6.28, v:0, hull:base.hull, cool:1, mode:'patrol', pa:0, dead:false, sinkY:0, respawn:1e9, obj:null, leg:1, wait:0,
    angry:false, attacked:false, foe:null, lost:0, calm:0, lane:0, spd:1, orbit:Math.random() < .5 ? 1 : -1, ring:200 + Math.random()*140, tacT:0, ...extra};
  pushOut(e, 120); buildEnemy(e); enemies.push(e); return e; }
function dropShips(test){ for (let i = enemies.length - 1; i >= 0; i--) if (test(enemies[i])){ const e = enemies[i]; if (e.obj) scene.remove(e.obj); enemies.splice(i, 1); } }

export const war3 = {next:rnd(WAR3.every), battle:null, siegeNext:WAR3.siegeFirst, spawned:false, warned:0};
function startBattle(){
  const pairs = [];
  for (const is of warIsles()){ const b = ownerOf(is); if (!SIDES3.includes(b) || fortsOf(b) <= WAR3.minForts || (is.fort && is.fort.dead)) continue;
    for (const o of neighbours(is)){ const a = ownerOf(o); if (SIDES3.includes(a) && a !== b && !leaderDown(a)) pairs.push({is, a, b}); } }
  if (!pairs.length) return; const p = pairs[Math.floor(Math.random()*pairs.length)];
  war3.battle = {...p, t:WAR3.battle}; if (dist(p.is, G.S) < 9000 || isExplored(p.is.x, p.is.y)) toast(`${SIDE_NAME[p.a]} attack${p.a === 'pirate' ? '' : 's'} ${p.is.name}`, 3.5); }
function endBattle(){ const B = war3.battle; war3.battle = null; if (ownerOf(B.is) !== B.b) return; // it changed hands meanwhile
  const fa = fortsOf(B.a), fb = fortsOf(B.b), p = Math.max(.2, Math.min(.8, .5 + WAR3.odds*(fb - fa)/Math.max(1, fa + fb))); // the weaker side has the better odds
  const near = dist(B.is, G.S) < 9000 || isExplored(B.is.x, B.is.y);
  if (Math.random() < p){ setOwner(B.is, B.a); if (near) toast(`${SIDE_NAME[B.a]} took ${B.is.name}`, 4); save(); }
  else if (near) toast(`${B.is.name} held against ${SIDE_NAME[B.a].replace('The p', 'the p')}`, 3.5); }
export const battleOdds = B => { const fa = fortsOf(B.a), fb = fortsOf(B.b); return Math.max(.2, Math.min(.8, .5 + WAR3.odds*(fb - fa)/Math.max(1, fa + fb))); };

// sieges: one of your cities that borders another side
function borderFoes(name){ const is = ISLANDS.find(i => i.name === name); return is ? [...new Set(neighbours(is).map(ownerOf).filter(s => SIDES3.includes(s) && (s === 'pirate' || !leaderDown(s))))] : []; } /* P143: a beaten leader's side attacks nobody; pirates without their king still raid your cities */
function startSiege(){
  const ready = Object.keys(G.S.cities || {}).filter(n => cityReadyNow(n) && borderFoes(n).length); if (!ready.length) return;
  const name = ready[Math.floor(Math.random()*ready.length)], foes = borderFoes(name), a = foes[Math.floor(Math.random()*foes.length)];
  G.S.siege = {name, a, t:WAR3.siegeTime}; war3.spawned = false; war3.warned = WAR3.siegeTime; sfx('horn');
  toast(`${SIDE_NAME[a]} attack${a === 'pirate' ? '' : 's'} your city of ${name}! Sail there to defend it: ${Math.round(WAR3.siegeTime/60)} minutes`, 6); save(); }
const cityReadyNow = n => { const c = (G.S.cities || {})[n]; return !!(c && Date.now()/1000 >= c.ready); };
function spawnSiege(){ const S = G.S.siege, is = ISLANDS.find(i => i.name === S.name); if (!is) { G.S.siege = null; return; }
  const kinds = S.a === 'pirate' ? ['galley', 'skiff', 'galley'] : [S.a, S.a, S.a];
  kinds.slice(0, WAR3.siegeShips).forEach((k, i) => { const ang = i*2.1 + Math.random(), R = is.r + 520; warShip(k, is.x + Math.cos(ang)*R, is.y + Math.sin(ang)*R, {siege:true, goal:is, stay:0}); });
  war3.spawned = true; }
function endSiege(won){ const S = G.S.siege; G.S.siege = null; dropShips(e => e.siege && (won || true));
  if (won){ G.S.gold += WAR3.siegeWin; sfx('fanfare'); toast(`The siege of ${S.name} is broken! +${WAR3.siegeWin}`, 5); save(); return; }
  const is = ISLANDS.find(i => i.name === S.name); delete (G.S.cities || {})[S.name];
  G.S.held = (G.S.held || []).filter(n => n !== S.name); G.S.freePorts = (G.S.freePorts || []).filter(n => n !== S.name); G.S.lost = [...new Set([...(G.S.lost || []), S.name])];
  if (is){ if (is.fort) is.fort.owner = null; setOwner(is, S.a); }
  sfx('horn'); toast(`${S.name} has fallen to ${SIDE_NAME[S.a].replace('The p', 'the p')}. Its upgrades are lost. Take it back to rebuild it.`, 6); save(); }
function warTick(dt){
  if (G.sinking || G.arenaOn) return;
  if (war3.battle){ war3.battle.t -= dt; if (war3.battle.t <= 0) endBattle(); }
  else if ((war3.next -= dt) <= 0){ war3.next = rnd(WAR3.every); startBattle(); }
  const S = G.S.siege;
  if (S){ if (!war3.spawned) spawnSiege(); if (!G.S.siege) return;
    const ships = enemies.filter(e => e.siege);
    for (const e of ships) if (!e.dead && dist(e, G.S) < e.spec.sight + 300) e.angry = true; // close by, they fight you
    if (ships.length && ships.every(e => e.dead)) return endSiege(true);
    S.t -= dt; const left = Math.ceil(S.t);
    for (const w of [240, 120, 60, 30]) if (war3.warned > w && left <= w){ war3.warned = w; toast(`${S.name} is under siege: ${w >= 60 ? w/60 + ' min' : w + ' s'} left`, 3.5); }
    if (S.t <= 0) endSiege(false); }
  else if (Object.keys(G.S.cities || {}).length && (war3.siegeNext -= dt) <= 0){ war3.siegeNext = rnd(WAR3.siegeEvery); startSiege(); }
}

// council missions: the war council of city c asks you to knock down one fortress of its rival, the nearest standing one
export function missionFor(c, from){ const foe = rival(c), list = warIsles().filter(is => ownerOf(is) === foe && is.fort && !is.fort.dead);
  if (!list.length) return null; const is = list.reduce((b, o) => dist(o, from) < dist(b, from) ? o : b);
  return {t:'fort', n:1, target:is.name, gold:WAR3.mission[Math.max(0, Math.min(2, (is.fort.tier || 1) - 1))], foe}; }
// the ally's ships are already fighting there when you take the mission
export function missionHelpers(w){ dropShips(e => e.helper); const is = w && ISLANDS.find(i => i.name === w.target); if (!is) return;
  for (let i = 0; i < WAR3.helpers; i++){ const ang = Math.random()*6.28, R = is.r + 700; warShip(w.city, is.x + Math.cos(ang)*R, is.y + Math.sin(ang)*R, {helper:true, goal:is, stay:0}); } }
// ---- P143 (war patch step 4): the leaders, their capitals, and the end of the war ----
// How strong a capital is right now: k = the share of its starting fortresses the side still holds (0 to 1), ships = its fleet, word = for the chart
const CAP_WORDS = [[.85, 'Impossible'], [.65, 'Very hard'], [.45, 'Hard'], [.25, 'Tough'], [.01, 'Close fight'], [-1, 'Fair fight']];
export function capitalStrength(s){ const L = LEADERS[s], n = fortsOf(s), k = Math.min(1, n/L.forts); return {k, forts:n, ships:L.least + Math.round((L.most - L.least)*k), word:CAP_WORDS.find(w => k >= w[0])[1]}; }
export const capitalOf = s => ISLANDS.find(i => i.capital && i.city === s);
// The fleet at the capital near you: {side, is, leader, left (ships still in the harbor), full, on (fighting you), calm}
let court = null, courtT = 0, winT = 0;
const escorts = () => enemies.filter(e => e.court && !e.leader && !e.dead && !e.leaving);
export const courtLeft = () => court ? court.left + escorts().length : 0;
function courtShip(at, extra = {}){ const L = LEADERS[court.side], i = court.n++; return warShip(court.k > .5 && i % 5 === 4 ? L.kind + 'Q' : L.kind, at.x, at.y, {court:true, guard:true, roamR:1500, home:{...court.at}, route:court.route, leg:i, lane:0, ...extra}); }
function openCourt(is){ const s = is.city, L = LEADERS[s], p = is.town ? is.town.pier : {x:is.x, y:is.y, dx:1, dy:0}, st = capitalStrength(s), at = {x:p.x + p.dx*L.out, y:p.y + p.dy*L.out}; pushOut(at, 300);
  court = {side:s, is, at, k:st.k, full:st.ships, left:st.ships, n:0, on:false, calm:0, relief:0, gate:{x:p.x + p.dx*(PIER_LEN + 170), y:p.y + p.dy*(PIER_LEN + 170)},
    route:[0, 1, 2, 3, 4].map(k => { const q = {x:at.x + Math.cos(k*1.257)*260, y:at.y + Math.sin(k*1.257)*260}; pushOut(q, 160); return q; })};
  const e = court.leader = warShip(L.kind, at.x, at.y, {court:true, leader:true, guard:true, roamR:1500, route:court.route, look:L.look, home:{...at}, ...(L.charge ? {charger:L.charge} : {}),
    spec:{...ENEMIES[L.kind], ...L.spec, name:`${L.name}, ${L.title}`, hull:Math.round(L.spec.hull*(1 + L.hullK*st.k)), dmg:L.spec.dmg*(1 + L.dmgK*st.k), gold:[300, 400], wood:200, bronze:60, iron:30, linen:20}});
  e.hull = e.spec.hull; e.obj.scale.setScalar(L.scale);
  for (let i = 0; i < Math.min(L.afloat, court.full); i++){ court.left--; courtShip(court.route[i % 5]); }
  toast(`${CITIES[s].name}'s capital. ${L.name} guards it with ${court.full} ships: ${st.word.toLowerCase()}`, 5); }
function closeCourt(){ if (court && court.leader.rushLine) scene.remove(court.leader.rushLine); dropShips(e => e.court); court = null; }
function courtSunk(e, byPlayer){ if (!court) return; if (e.leader){ if (byPlayer) leaderFalls(court.side); } else if (!byPlayer) court.left++; } // a ship lost to someone else is replaced
function courtTick(dt){
  courtT -= dt; if (courtT <= 0){ courtT = .5;
    winTick();
    if (!court){ if (!G.arenaOn && !G.sinking) for (const is of ISLANDS) if (is.capital && LEADERS[is.city] && !leaderDown(is.city) && dist(is, G.S) < is.r + LEADERS.near){ openCourt(is); break; } }
    else if (dist(court.is, G.S) > court.is.r + LEADERS.drop){ closeCourt(); }
    else for (let i = enemies.length - 1; i >= 0; i--){ const e = enemies[i]; if (e.court && ((e.dead && e.sinkT > 16) || (e.leaving && dist(e, G.S) > 2400)) && e !== court.leader){ scene.remove(e.obj); enemies.splice(i, 1); } } }
  if (!court || leaderDown(court.side)) return;
  const L = LEADERS[court.side], all = [court.leader, ...escorts()], angry = all.some(e => e.angry);
  if (angry && !court.on){ court.on = true; setTimeout(() => { if (court) say(court.leader, L.line); }, 900); }
  if (!court.on) return;
  if (angry){ court.calm = 0; for (const e of all) if (!e.angry && dist(e, G.S) < 1500 && !playerSafe(e)){ e.angry = true; e.lost = 0; } } // one fights, all fight
  else if ((court.calm += dt) > LEADERS.calm){ const hurt = courtLeft() < court.full || court.leader.hull < court.leader.spec.hull; closeCourt(); if (hurt) toast(`${CITIES[L.kind].name}'s fleet is whole again`, 3.5); return; }
  if (court.left > 0 && escorts().length < L.afloat && (court.relief += dt) > LEADERS.relief){ court.relief = 0; court.left--;
    const at = [court.gate, ...court.route].find(p => dist(p, G.S) > 650) || court.gate; startFight(courtShip(at, {angry})); sfx('horn', at); } }
// A leader sinks: his side attacks nobody any more. Its fortresses stay, but fight only if you attack them.
function leaderFalls(s){ const S = G.S, L = LEADERS[s], ld = court.leader;
  S.leaders = {...(S.leaders || {}), [s]:Math.floor(Date.now()/1000)}; S.gold += L.prize; if (ld.rushLine) ld.rushLine.visible = false;
  for (const e of enemies) if (e.city === s && !e.dead){ e.angry = false; e.trespass = false; e.goal = null; e.lost = 0; if (e.mode === 'chase') e.mode = 'patrol'; if (e.court && e !== ld){ e.leaving = true; e.roamR = 1e9; const a = Math.atan2(e.y - S.y, e.x - S.x); e.route = [{x:e.x + Math.cos(a)*4000, y:e.y + Math.sin(a)*4000}]; } }
  crimeT = 0; trespass = null; if (war3.battle && war3.battle.a === s) war3.battle = null;
  if (S.siege && S.siege.a === s) endSiege(true);
  if (S.war && S.war.city === s){ if (S.war.got >= S.war.n) S.gold += S.war.gold; S.war = null; } // nobody is left to hand it in to
  revealArea(court.is); award(s); save(); G.shake = 1; sfx('fanfare'); toast(`${L.name} is beaten! ${CITIES[s].name} attacks no more. +${L.prize.toLocaleString('en-US')}`, 6);
  setTimeout(() => document.dispatchEvent(new CustomEvent('leaderdown', {detail:s})), 6000); }
// The war's score, for the War page; and its end: every fortress yours and all three leaders beaten
export const warScore = () => { const all = warIsles(); return {forts:all.filter(is => ownerOf(is) === 'you').length, of:all.length, leaders:SIDES3.filter(leaderDown).length}; };
function winTick(){ const w = warScore(); if (G.S.won || w.forts < w.of || w.leaders < 3 || G.sheetOpen || G.sinking || G.arenaOn){ winT = 0; return; }
  if ((winT += .5) < 8) return; winT = 0; G.S.won = Math.floor(Date.now()/1000); G.S.gold += LEADERS.win; award('sea'); save(); sfx('fanfare'); document.dispatchEvent(new Event('warwon')); }
export const courtTest = {get court(){ return court; }, openCourt, closeCourt, courtTick, winTick, sinkEnemy}; // for checks in a test page
export const warTest = {startBattle, endBattle, startSiege, endSiege, spawnSiege, warTick}; // for checks in a test page
