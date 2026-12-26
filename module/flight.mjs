import { ID, clamp } from "./config.mjs";
import { eliteEdge } from "./board.mjs";
import { syncCockpit } from "./cockpit.mjs";
import { wrecksOf } from "./wreck.mjs";
import { spotlight } from "./reticle.mjs";
import { mustAct, keepRoll, isLow, groundRoll, mustLand, fateOf, FATES, SURFACES, surfaceOf, sceneOf } from "./ground.mjs";
/* Flying on the map: the table's movement and firing rules, the turn carousel and the altimeter. */
const rule = (k) => game.settings.get(ID, k);
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
const say = (m) => void ui.notifications.warn(m);
const state = { free: false, arc: true, ahead: null, who: null, flying: false, sel: null, hover: null };
const isPlane = (c) => c?.actor?.type === "plane";
/** Zeppelins and ships move by the same rules at half the speed and never turn around. Zeppelins hold their height; ships are always at 0. */
const zep = (actor) => actor?.type === "vehicle" && ["zeppelin", "ship"].includes(actor.system.kind);
const afloat = (actor) => actor?.type === "vehicle" && actor.system.kind === "ship";
const isZep = (c) => zep(c?.actor);
export const isFlier = (c) => isPlane(c) || isZep(c);
const isDown = (c) => c.isDefeated || !!c.getFlag?.(ID, "doomed") || ["out", "gone"].includes(c.actor?.system?.stateKey) || (isZep(c) && c.actor.system.stateKey === "down") || (["pilot", "npc"].includes(c.actor?.type) && c.actor.system.stateKey === "down" && c.actor.type === "npc");

/* ------------------------------------------------ Rounds: everyone rolls, then turns go from the highest roll down */
export const isReady = (combat) => !!combat?.started && combat.getFlag(ID, "ready") === combat.round;
const missing = (combat) => combat.combatants.filter((c) => c.initiative === null && !isDown(c));
export async function checkReady(combat, force = false) {
  if (!combat?.started || !game.users.activeGM?.isSelf || isReady(combat) || !combat.combatants.some((c) => c.initiative !== null)) return;
  // A new round counts only after its rolls have been cleared.
  if (!force && (missing(combat).length || (combat.round > 1 && combat.getFlag(ID, "opened") !== combat.round))) return;
  await combat.update({ turn: 0, [`flags.${ID}.ready`]: combat.round });
}
const activeOf = (combat) => (isReady(combat) ? combat.combatant : null);

/* ------------------------------------------------ Geometry. Heading 0 is up the map. Token art points down when it is not rotated, as Foundry expects; "nose" says otherwise. */
/** What is saved for a token. While it is animated, the document itself shows the values of the current frame. */
const saved = (doc) => doc._source ?? doc;
const heading = (doc) => { const a = (saved(doc).rotation ?? 0) + Number(doc.actor?.system?.nose ?? 180); return ((Math.round(a / 45) * 45) % 360 + 360) % 360; };
const STEP = { 0: [0, -1], 45: [1, -1], 90: [1, 0], 135: [1, 1], 180: [0, 1], 225: [-1, 1], 270: [-1, 0], 315: [-1, -1] };
const sizeOf = (doc) => doc.parent?.grid?.size ?? 100;
const rectOf = (doc) => { const s = sizeOf(doc); return { x: saved(doc).x, y: saved(doc).y, w: (doc.width ?? 1) * s, h: (doc.height ?? 1) * s }; };
const ahead = (doc, n) => { const [dx, dy] = STEP[heading(doc)], s = sizeOf(doc); return { x: Math.round(saved(doc).x + dx * n * s), y: Math.round(saved(doc).y + dy * n * s) }; };
/** How many squares are left before the edge of the map. */
function room(doc, n) {
  const d = doc.parent?.dimensions; if (!d) return n;
  const r = rectOf(doc), inside = (p) => p.x >= d.sceneX - 1 && p.y >= d.sceneY - 1 && p.x + r.w <= d.sceneX + d.sceneWidth + 1 && p.y + r.h <= d.sceneY + d.sceneHeight + 1;
  if (!inside(r)) return n;
  let k = 0; while (k < n && inside(ahead(doc, k + 1))) k++; return k;
}
/** The nose of the plane. */
export function tip(doc) {
  const r = rectOf(doc), a = (heading(doc) * Math.PI) / 180;
  return { x: r.x + r.w / 2 + (Math.sin(a) * r.w) / 2, y: r.y + r.h / 2 - (Math.cos(a) * r.h) / 2 };
}
/* A zeppelin or a ship is a long hull in a square token: it is hit, and it shoots, from the hull and not from the empty corners. */
/** Half the width of the hull, as a share of its length, at t: -1 is the stern and 1 the bow. */
const girth = (actor, t) => ((actor.system.beam ?? 24) / 200) * (afloat(actor) ? (t > 0.35 ? Math.sqrt(Math.max(0, 1 - ((t - 0.35) / 0.65) ** 2)) : 1) : Math.sqrt(Math.max(0, 1 - t * t)));
function hullPoints(doc, at = rectOf(doc), deg = heading(doc)) {
  const r = rectOf(doc), a = (deg * Math.PI) / 180, u = [Math.sin(a), -Math.cos(a)], cx = at.x + r.w / 2, cy = at.y + r.h / 2, out = [];
  for (let i = -8; i <= 8; i++) for (const k of [-1, 0, 1]) { const t = i / 8, l = (t * r.w) / 2, q = k * girth(doc.actor, t) * r.w; out.push({ x: cx + u[0] * l - u[1] * q, y: cy + u[1] * l + u[0] * q }); }
  return out;
}
function rectPoints(doc) { const r = rectOf(doc), out = []; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) out.push({ x: r.x + (r.w * i) / 4, y: r.y + (r.h * j) / 4 }); return out; }
const pointsOf = (doc) => (zep(doc.actor) ? hullPoints(doc) : rectPoints(doc));
/** Is this point over the token? */
function over(doc, p) {
  const r = rectOf(doc); if (!zep(doc.actor)) return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  const a = (heading(doc) * Math.PI) / 180, dx = p.x - r.x - r.w / 2, dy = p.y - r.y - r.h / 2, l = dx * Math.sin(a) - dy * Math.cos(a), q = dx * Math.cos(a) + dy * Math.sin(a);
  const t = l / (r.w / 2); return Math.abs(t) <= 1 && Math.abs(q) <= girth(doc.actor, t) * r.w;
}
const walled = (a, b) => { try { return !!CONFIG.Canvas.polygonBackends.sight.testCollision(a, b, { type: "sight", mode: "any" }); } catch { return false; } };

/* ------------------------------------------------ Reach */
export const isBomb = (item) => (item.type === "subsystem" || item.system.category === "ordinance") && /bomb|nuclear|napalm/i.test(item.name) && !/missile|rocket/i.test(item.name);
const isMissile = (item) => item.system.category === "missile" || /missile/i.test(item.name);
/** How wide the arc of this weapon is, in degrees. */
const arcOf = (item) => rule(isMissile(item) ? "missileArc" : "arcWidth");
/** Squares a weapon reaches: guns 10, rockets, torpedoes and missiles 15, Jet Age missiles 35. Bombs fall inside a circle of 4 squares around the plane. */
export function reach(item) {
  const s = item.system, n = item.name; if (item.type === "subsystem" && !s.hasAttack) return 0;
  if (s.range > 0) return s.range;
  if (isBomb(item)) return 4;
  if (item.type === "subsystem") return 10;
  if (["gun", "turret"].includes(s.category)) return 10;
  if (isMissile(item)) return s.expansion === "jet" ? 35 : 15;
  if (/rocket|torpedo/i.test(n)) return 15;
  return /cannon|fixed gun/i.test(n) ? 10 : 0;
}
/** Weapons for surface targets only say so in their text. Returns why this target is out of the question, or "". */
function unfit(item, target) {
  const t = String(item.system.special ?? ""); if (!/(ground|waterborne|ship|submarine)[^.]*\bonly\b/i.test(t)) return "";
  if (target.type === "plane" || (target.type === "vehicle" && ["airship", "zeppelin"].includes(target.system.kind))) return "is in the air. This weapon is for surface targets";
  return /waterborne/i.test(t) && !afloat(target) ? "is not in the water" : "";
}
/** A zeppelin's gunners cover every side, so only distance and walls count, from the nearest part of the hull. */
function broadside(from, to, item, max) {
  const s = sizeOf(from), mine = hullPoints(from), theirs = pointsOf(to); if (theirs.some((q) => over(from, q))) return { ok: true, squares: 0 };
  let best = Infinity, far = Infinity;
  for (const p of mine) for (const q of theirs) { const d = Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) / s; far = Math.min(far, d); if (d < best && !walled(p, q)) best = d; }
  if (best === Infinity) return { ok: false, why: "is hidden: something blocks the line of sight" };
  const squares = Math.ceil(best - 0.01); return squares <= max ? { ok: true, squares } : { ok: false, squares, why: `is ${squares} squares away. ${item.name}: reach ${max}` };
}
/* What a plane covers on the map: all of its squares, or the hull of a zeppelin. */
const footprint = (doc) => { if (zep(doc.actor)) { const o = outline(hullPoints(doc), 0), out = []; for (let i = 0; i < o.length; i += 2) out.push({ x: o[i], y: o[i + 1] }); return out; } const r = rectOf(doc); return [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }]; };
const dir = (deg) => { const a = (deg * Math.PI) / 180; return [Math.sin(a), -Math.cos(a)]; };
/** The front edge of a plane, wing tip to wing tip. The arc opens from all of it. */
function front(doc) {
  const r = rectOf(doc), h = heading(doc), u = dir(h), v = dir(h + 90), k = r.w / 2, c = { x: r.x + k + u[0] * k, y: r.y + r.h / 2 + u[1] * k };
  return { h, u, left: { x: c.x - v[0] * k, y: c.y - v[1] * k }, right: { x: c.x + v[0] * k, y: c.y + v[1] * k } };
}
/** The part of a shape where f is not negative. */
function clip(poly, f) {
  const out = [];
  poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length], fa = f(a), fb = f(b); if (fa >= 0) out.push(a); if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) { const t = fa / (fa - fb); out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); } });
  return out;
}
const area = (poly) => Math.abs(poly.reduce((t, a, i) => { const b = poly[(i + 1) % poly.length]; return t + a.x * b.y - b.x * a.y; }, 0)) / 2;
/** Which part of a target lies inside the firing arc. */
function inArc(from, to, half) {
  const { h, u, left, right } = front(from), a = dir(h - half), b = dir(h + half);
  let part = clip(footprint(to), (p) => u[0] * (p.x - left.x) + u[1] * (p.y - left.y));
  part = clip(part, (p) => a[0] * (p.y - left.y) - a[1] * (p.x - left.x));
  return clip(part, (p) => b[1] * (p.x - right.x) - b[0] * (p.y - right.y));
}
const along = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
const rim = (poly) => { const c = { x: 0, y: 0 }; for (const p of poly) { c.x += p.x / poly.length; c.y += p.y / poly.length; } return [c, ...poly.flatMap((p, i) => along(p, poly[(i + 1) % poly.length], 8))]; };
/** Can this plane bring this weapon to bear? Every square the target covers counts, and so does the whole width of the arc. Returns { ok, why, squares }. */
export function sight(from, to, item) {
  const no = unfit(item, to.actor); if (no) return { ok: false, why: no };
  const max = reach(item); if (!max) return { ok: true };
  if (zep(from.actor)) return broadside(from, to, item, max);
  if (isBomb(item)) {
    // A circle around the plane: any square of the target inside it will do.
    const r = rectOf(from), c = { x: r.x + r.w / 2, y: r.y + r.h / 2 }, far = over(to, c) ? 0 : Math.min(...rim(footprint(to)).map((q) => Math.hypot(q.x - c.x, q.y - c.y))) / sizeOf(from);
    return far <= max + 0.02 ? { ok: true, squares: Math.ceil(far - 0.02) } : { ok: false, squares: Math.ceil(far), why: `is ${Math.ceil(far)} squares away. ${item.name}: drop within ${max}` };
  }
  if (over(to, tip(from))) return { ok: true, squares: 0 };
  const s = sizeOf(from), turret = item.system.category === "turret", part = turret ? footprint(to) : inArc(from, to, arcOf(item) / 2);
  if (part.length < 3 || area(part) < s * s * 0.01) return { ok: false, why: "is not ahead of the nose" };
  const f = front(from), mine = turret ? rim(footprint(from)) : along(f.left, f.right, 8), theirs = rim(part);
  let best = Infinity;
  for (const p of mine) for (const q of theirs) { const d = Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) / s; if (d < best && !walled(p, q)) best = d; }
  if (best === Infinity) return { ok: false, why: "is hidden: something blocks the line of sight" };
  const squares = Math.max(0, Math.ceil(best - 0.05));
  return squares <= max ? { ok: true, squares } : { ok: false, squares, why: `is ${squares} squares away. ${item.name} reaches ${max}` };
}
/** Enemy planes this one has on its nose: +1 each to the Dogfighting check that sets the turn order, and to no other roll. They must be ahead of the nose, in sight, and in reach of a forward weapon. */
export function onNose(c) {
  if (!rule("flightRules") || !isPlane(c) || c.initiative !== null || c.actor.system.crippled || !c.token) return 0;
  const side = Math.sign(c.token.disposition ?? 0), guns = arms(c).filter((i) => i.system.category !== "turret" && !isBomb(i)); if (!side || !guns.length) return 0;
  return (c.combat ?? c.parent).combatants.filter((x) => isPlane(x) && !x.hidden && !isDown(x) && x.token && x.token.parent === c.token.parent && Math.sign(x.token.disposition ?? 0) === -side && guns.some((i) => sight(c.token, x.token, i).ok)).length;
}
const combatantOf = (doc) => (game.combat?.started ? game.combat.combatants.find((c) => c.tokenId === doc?.id && isFlier(c)) : null);
const tokenOf = (actor) => actor.token ?? game.combat?.combatants.find((c) => c.actor?.uuid === actor.uuid && c.token)?.token ?? actor.getActiveTokens?.()[0]?.document ?? null;
/** Called before an attack roll. Returns the reason it is not allowed, or "". */
export function shotBlocked(actor, item, target) {
  if (!rule("flightRules") || state.free || !(actor.type === "plane" && item.type === "armament" || zep(actor) && item.type === "subsystem") || !game.combat?.started) return "";
  const a = tokenOf(actor), b = target?.token?.document; if (!a || !b || a.parent !== b.parent || !combatantOf(a)) return "";
  const r = sight(a, b, item); return r.ok ? "" : `${target.name} ${r.why}.`;
}

/* ------------------------------------------------ Moving: fly ahead, and once enough squares are behind you, turn */
const rollOf = (c) => Math.max(0, Math.floor(c.initiative ?? 0));
/** Squares a plane can fly straight ahead: its Dogfighting roll plus its Performance. */
const perfOf = (c) => Number(c.actor?.system?.perf ?? 0);
const speedOf = (c) => (isZep(c) ? (c.actor.system.adrift ? 0 : Math.max(0, Math.floor((rollOf(c) + perfOf(c)) / 2))) : Math.max(0, rollOf(c) + perfOf(c)));
const speedText = (c) => (isZep(c) ? "half of " : "") + `${rollOf(c)} rolled ${perfOf(c) < 0 ? "−" : "+"} ${Math.abs(perfOf(c))} Performance`;
/** Why this plane may not move now, or "". */
function grounded(c) {
  const combat = c.combat ?? c.parent, now = activeOf(combat);
  if (!isReady(combat)) return "Wait until everyone has rolled Dogfighting.";
  return now?.id !== c.id ? `It is ${now?.name ?? "another plane"}’s turn.` : "";
}
/** This round's move so far: { squares, turn, hand, from }. */
const moveOf = (c) => { const m = c.getFlag(ID, "moved"); return m?.round === (c.combat ?? c.parent).round ? { squares: 0, turn: 0, hand: false, ...m } : { squares: 0, turn: 0, hand: false }; };
const hasMoved = (m) => m.squares > 0 || !!m.turn || m.hand;
/** Where the needle starts: the squares flown last time, or all of them the first time. */
const usual = (c, max) => clamp(state.ahead || c.getFlag(ID, "moved")?.last || max, 1, max);
/** Squares still to fly this turn. A turn ends the flight. */
const leftOf = (c) => { const m = moveOf(c); return m.turn ? 0 : Math.max(0, speedOf(c) - m.squares); };
/* A plane attacked while on Escape Defence runs for it: on its next turn it may not turn, unless the edge of the map is right ahead. */
const fleeing = (c) => { const f = c.getFlag(ID, "fled"); return !!f && isPlane(c) && !(f.during === (c.combat ?? c.parent).round); };
/** Flying its Performance straight on would take it off the map. */
const cornered = (c) => { const n = Math.max(1, perfOf(c)); return room(c.token, n) < n; };
/** An attack was made on this plane. stance is the Defence it used. Called on the attacker's client, which may not own the target. */
export async function attacked(target, stance) {
  const combat = game.combat; if (stance !== "escape" || !rule("flightRules") || !combat?.started || target?.actor?.type !== "plane") return;
  const c = combat.combatants.find((x) => isPlane(x) && target.token?.document && x.tokenId === target.token.document.id) ?? combat.combatants.find((x) => isPlane(x) && x.actor.uuid === target.actor.uuid);
  if (!c) return;
  if (c.isOwner) return setFled(combat, c);
  if (game.users.activeGM) game.socket.emit(`system.${ID}`, { op: "fled", combat: combat.id, combatant: c.id });
}
/** Hit during its own turn, it runs on the next one; "during" remembers that. */
const setFled = (combat, c) => c.update({ [`flags.${ID}.fled`]: { on: true, during: activeOf(combat)?.id === c.id ? combat.round : 0 } });
export const fledFromSocket = (d) => { const combat = game.combats.get(d.combat), c = combat?.combatants.get(d.combatant); return isPlane(c) && combat.started ? setFled(combat, c) : null; };
/** The turn is over, and with it the running. */
export async function turnOver(combat) { const c = activeOf(combat); if (c?.isOwner && fleeing(c)) await c.update({ [`flags.${ID}.fled`]: null }); }
/** Why this turn is not open yet, or "". A plane stopped by the edge of the map may always turn. */
function turnBlocked(c, back) {
  const m = moveOf(c), need = back ? 5 : 2;
  if (!m.turn && fleeing(c) && !cornered(c)) return `${c.name} is escaping: it was attacked, so it flies straight this turn.`;
  if (isZep(c) && (back || c.actor.system.adrift)) return back ? `${c.name} is too big to turn around in one move.` : `${c.name} is adrift and cannot move.`;
  if (back && rollOf(c) < 5) return `Turning around needs a Dogfighting roll of 5. ${c.name} rolled ${rollOf(c)}.`;
  return m.squares >= need || m.edge || (!m.turn && !room(c.token, 1)) ? "" : `Fly ${need} squares first: ${m.squares} flown.`;
}
const apart = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
/** Turn a token on the spot and make sure of it, on the document and on the screen. Options are never reused: Foundry writes the finished flight into them. */
async function face(doc, rotation) {
  const done = () => apart(saved(doc).rotation ?? 0, rotation) < 0.5;
  await doc.update({ rotation }, { wbFlight: true });
  if (!done()) {
    console.warn("Warbirds | the turn was not accepted by itself; sending it with a one-pixel move");
    const x = saved(doc).x; await doc.update({ x: x + 1, rotation }, { wbFlight: true, animate: false }); await doc.update({ x }, { wbFlight: true, animate: false });
  }
  // The picture must follow: if it is still pointing the old way after the turn should have played, redraw it.
  setTimeout(() => { const o = doc.object; if (!o?.mesh || o.destroyed || !done() || apart(o.mesh.angle, rotation) < 1) return; console.warn("Warbirds | redrawing a token that did not turn"); o.stopAnimation?.({ reset: true }); o.renderFlags?.set({ refreshRotation: true }); }, 1500);
}
/** Let the flight play out: its whole length first, then a little longer if the token is still seen on the way. */
async function arrival(doc, to, time) {
  if (!doc.object) return;
  await new Promise((r) => setTimeout(r, time + 60));
  const end = Date.now() + 1500;
  while (Date.now() < end) {
    const p = doc.object?.position; if (!p || (Math.abs(p.x - to.x) < 1 && Math.abs(p.y - to.y) < 1)) return;
    await new Promise((r) => setTimeout(r, 40));
  }
}
const mark = (c, m) => c.update({ [`flags.${ID}.moved`]: { squares: 0, turn: 0, base: 0, hand: false, edge: false, forced: false, ...m, round: (c.combat ?? c.parent).round } });
const place = (doc) => ({ x: saved(doc).x, y: saved(doc).y, rotation: saved(doc).rotation ?? 0 });
/** kind: "ahead" with n squares, "turn" with 45 left or right, or "back". */
export async function fly(doc, kind, value) {
  const c = combatantOf(doc); if (!c || state.flying) return;
  const why = grounded(c); if (why) return say(why);
  const m = moveOf(c), from = m.from ?? place(doc);
  if (kind === "ahead") {
    if (isZep(c) && c.actor.system.adrift) return say(`${c.name} is adrift and cannot move.`);
    if (m.turn) return say(`${c.name} has turned, and that ends its move. Take the move back to change it.`);
    const want = Number(value); if (!(want >= 1) || want > leftOf(c)) return say(`${c.name} can fly ${leftOf(c)} more squares: ${speedText(c)}.`);
    const n = room(doc, want); if (!n) return say("The edge of the map is dead ahead. Turn instead.");
    state.ahead = null; state.flying = true;
    try { await mark(c, { ...m, from, squares: m.squares + n, last: n }); await glide(doc, n); } finally { state.flying = false; refreshHud(); }
    return;
  }
  const back = kind === "back", turn = back ? 180 : Number(value); if (!back && ![-45, 45].includes(turn)) return;
  const shut = turnBlocked(c, back); if (shut) return say(shut);
  // Pressing the turn already made takes it off again; another one replaces it.
  const base = m.turn ? m.base : place(doc).rotation, to = m.turn === turn ? 0 : turn;
  state.flying = true;
  try { await mark(c, { ...m, from, base, turn: to, edge: m.edge || m.squares < (back ? 5 : 2) }); await face(doc, (((base + to) % 360) + 360) % 360); } finally { state.flying = false; refreshHud(); }
}
/** Straight ahead, animated, and back only when the token has arrived: a turn sent on the way would cut the flight short. */
async function glide(doc, n) {
  const time = Math.max(350, n * 170), to = ahead(doc, n);
  await doc.update(to, { wbFlight: true, animation: { duration: time } }); await arrival(doc, to, time);
}
/** A plane cannot hang in the air: one that ends its turn without moving flies its Performance straight ahead. */
export const driftOf = (c) => (isPlane(c) && c.token && !c.isDefeated && c.actor.system.stateKey !== "gone" && !hasMoved(moveOf(c)) ? room(c.token, Math.max(0, perfOf(c))) : 0);
export async function drift(combat, everyone = false) {
  if (!rule("flightRules") || !isReady(combat)) return;
  for (const c of everyone ? [...combat.combatants] : [combat.combatant]) {
    if (!c?.isOwner) continue;
    const n = driftOf(c); if (!n) continue;
    await mark(c, { from: place(c.token), squares: n, turn: 0, forced: true });
    ui.notifications.info(`${c.name} did not move, so it flies ${n} ${n === 1 ? "square" : "squares"} ahead.`);
    const time = Math.max(350, n * 170); await c.token.update(ahead(c.token, n), { wbFlight: true, animation: { duration: time } });
  }
}
/** What a wreck needs to know: how high it was, and how far it last flew in one move. */
export const heightOf = (combat, c) => altitude(combat, c) ?? (rule("startAltitude") || 5);
export const lastSpeed = (c) => { const m = c.getFlag(ID, "moved"); return Math.max(1, m?.squares || m?.last || perfOf(c)); };
/** Straight on without a pilot, and no farther than the edge of the map. */
export async function coast(doc, n) {
  n = room(doc, n); if (!n) return;
  const time = Math.max(350, n * 170), to = ahead(doc, n); await doc.update(to, { wbFlight: true, animation: { duration: time } });
  if (doc.object) await arrival(doc, to, time); else await new Promise((r) => setTimeout(r, time));
}
async function undo(c) {
  const m = moveOf(c), combat = c.combat ?? c.parent; if (!m.from || activeOf(combat)?.id !== c.id) return;
  state.ahead = null; await c.token.update({ ...m.from }, { wbFlight: true, animate: false }); await c.update({ [`flags.${ID}.moved`]: { round: -1, from: m.from, squares: 0, turn: 0, hand: false, forced: false, edge: false } });
}
/** Tokens can always be moved by hand. The table is told, and on the plane's own turn it counts as having moved. */
function beforeHand(doc, changes, options, user) { if (!options.wbFlight && user === game.user.id) options.wbFrom = place(doc); }
let told = 0;
function byHand(doc, changes = {}, options = {}, user = null) {
  if (options.wbFlight || user !== game.user.id || !rule("flightRules") || !["x", "y", "rotation"].some((k) => k in changes)) return;
  const was = options.wbFrom, now = place(doc), c = combatantOf(doc), moved = !was || was.x !== now.x || was.y !== now.y; if (!c || (!moved && was.rotation === now.rotation)) return;
  if (Date.now() - told > 700) ui.notifications.info("Free movement correction applied"); told = Date.now();
  const m = moveOf(c); if (moved && !m.hand && activeOf(c.combat ?? c.parent)?.id === c.id) mark(c, { ...m, from: m.from ?? was ?? now, hand: true });
}

/* ------------------------------------------------ Altitude. Every plane keeps its own; the flag "ground" on the combat is only the height at which planes join. */
const TOP = 15;
/** Planes in the air, Crippled ones too: they sink like the rest. */
export const aloft = (c) => isPlane(c) && !c.isDefeated && c.actor.system.stateKey !== "gone" && !c.getFlag?.(ID, "doomed");
export const altitude = (combat, c) => (combat.groundRounds === null ? null : afloat(c.actor) ? 0 : clamp(c.getFlag(ID, "height") ?? combat.groundRounds, 0, TOP));
const flying = (combat) => combat.combatants.filter(aloft);
/** The lowest plane: how many rounds until somebody must pull up. */
export const lowest = (combat) => { const l = combat.groundRounds === null ? [] : flying(combat).map((c) => altitude(combat, c)); return l.length ? Math.min(...l) : combat.groundRounds; };
/** Set every plane from its current height. For the GM. */
export async function setHeights(combat, fn) {
  const l = flying(combat).map((c) => ({ _id: c.id, [`flags.${ID}.height`]: clamp(fn(altitude(combat, c)), 0, TOP) }));
  if (l.length) await combat.updateEmbeddedDocuments("Combatant", l);
}
/** Attacker and target of a shot between aircraft, or null. */
const flies = (a) => a?.type === "plane" || zep(a);
function pair(actor, target) {
  const combat = game.combat; if (!rule("flightRules") || !combat?.started || combat.groundRounds === null || !flies(actor) || !flies(target?.actor)) return null;
  const find = (doc, a) => combat.combatants.find((c) => isFlier(c) && doc && c.tokenId === doc.id) ?? combat.combatants.find((c) => isFlier(c) && c.actor.uuid === a.uuid);
  const me = find(tokenOf(actor), actor), it = find(target.token?.document, target.actor);
  return me && it ? { combat, me, it } : null;
}
/** Shooting down at a lower plane is easier, up at a higher one harder: +1, 0 or -1. */
export function heightEdge(actor, target) { const p = pair(actor, target); return p ? Math.sign(altitude(p.combat, p.me) - altitude(p.combat, p.it)) : 0; }
/** Firing pulls the shooter one step toward the target's height. edge is what heightEdge said before the shot. */
export async function firedAt(actor, target, edge) {
  const p = edge ? pair(actor, target) : null; if (!p || !p.me.isOwner || isZep(p.me)) return;
  const to = clamp(altitude(p.combat, p.me) - edge, 0, TOP);
  await p.me.update({ [`flags.${ID}.height`]: to });
  if (to === 0) await mustAct([p.me]);
}
export const CLIMB = 3;
/** A successful Pull Up lifts the plane three steps, once a round. Reserve added later counts too. */
export async function pulledUp(card) {
  await keepRoll(card);
  const combat = game.combat; if (!card?.pullup || card.crit || card.difficulty === null || card.total < card.difficulty || !combat?.started || combat.groundRounds === null || !rule("flightRules")) return;
  for (const c of combat.combatants) if (isPlane(c) && c.actor.uuid === card.actor && c.isOwner && c.getFlag(ID, "pulled") !== combat.round)
    await c.update({ [`flags.${ID}.pulled`]: combat.round, [`flags.${ID}.height`]: clamp(altitude(combat, c) + CLIMB, 0, TOP) });
}
/** A new round: every plane sinks one step. With reroll, its Dogfighting roll is cleared in the same update. */
export async function newRoundFor(combat, reroll) {
  const fall = combat.groundRounds !== null, l = [];
  for (const c of combat.combatants) if (isFlier(c)) {
    const u = { _id: c.id }; if (reroll) u.initiative = null;
    if (fall && aloft(c)) u[`flags.${ID}.height`] = Math.max(0, altitude(combat, c) - 1);
    if (Object.keys(u).length > 1) l.push(u);
  }
  if (l.length) await combat.updateEmbeddedDocuments("Combatant", l);
  if (fall) { const low = atGround(combat); if (low.length) await mustAct(low); }
}
export const atGround = (combat) => combat.combatants.filter((c) => isLow(combat, c));

/* ------------------------------------------------ What is drawn on the map */
let sketch = null;
function draw() {
  if (sketch && !sketch.destroyed) sketch.destroy(); sketch = null;
  const combat = game.combat, c = activeOf(combat);
  if (state.flying || !canvas?.ready || typeof PIXI === "undefined" || !isFlier(c) || !c.token?.object || c.token.parent !== canvas.scene) return;
  const guide = rule("flightRules") && c.isOwner; if (!guide && (!isZep(c) || (c.hidden && !game.user.isGM))) return;
  const doc = c.token, s = sizeOf(doc), g = new PIXI.Graphics(); g.eventMode = "none"; sketch = canvas.interface.addChild(g);
  if (guide) guides(c, doc, s, g);
  if (isZep(c)) {
    const r = rectOf(doc), x = r.x + r.w / 2, y = r.y + r.h / 2, big = Math.min(s * 1.05, (r.w * (c.actor.system.beam ?? 24)) / 200), pts = [];
    for (let k = 0; k < 10; k++) { const a = (k * Math.PI) / 5, q = big * (k % 2 ? 0.34 : 0.86); pts.push(x + Math.sin(a) * q, y - Math.cos(a) * q); }
    g.lineStyle(big * 0.09, 0xf4ecd8, 1).beginFill(0x8a211e, 1).drawCircle(x, y, big).endFill().lineStyle(0).beginFill(0xf4ecd8, 1).drawPolygon(pts).endFill();
  }
}
const GUN = 0xa8201c, BOMB = 0xa9d8a0;
/** The different zones a craft's weapons cover, widest first: [reach, kind]. A kind of null is not drawn. */
function zones(c, kind) {
  const m = new Map(); for (const i of arms(c)) { const k = kind(i); if (k !== null) m.set(`${reach(i)}.${k}`, [reach(i), k]); }
  return [...m.values()].sort((a, b) => b[0] - a[0]);
}
/** Reach and moves, for whoever flies the aircraft whose turn it is. */
function guides(c, doc, s, g) {
  const r = rectOf(doc), p = tip(doc), h = heading(doc);
  if (state.arc && isZep(c)) {
    // The guns fire all round: one outline around the whole hull for each reach.
    for (const [far, bomb] of zones(c, (i) => isBomb(i))) g.lineStyle(3, bomb ? BOMB : GUN, 0.8).beginFill(bomb ? BOMB : GUN, bomb ? 0.14 : 0.07).drawPolygon(outline(hullPoints(doc), far * s)).endFill();
  } else if (state.arc) {
    // One outline for each reach the plane carries. It opens from the whole front of the plane, as the shots do.
    const f = front(doc), mid = [r.x + r.w / 2, r.y + r.h / 2];
    for (const [far, width] of zones(c, (i) => (i.system.category === "turret" ? null : isBomb(i) ? "bomb" : arcOf(i)))) {
      if (width === "bomb") { g.lineStyle(3, BOMB, 0.9).beginFill(BOMB, 0.16).drawCircle(...mid, far * s).endFill(); continue; }
      const half = width / 2;
      const pts = [f.left.x, f.left.y], ray = (o, deg) => { const [x, y] = dir(deg), q = (far * s) / Math.max(Math.abs(x), Math.abs(y)); pts.push(o.x + x * q, o.y + y * q); };
      for (let k = 0; k <= 12; k++) ray(f.left, h - half + (half * k) / 12);
      for (let k = 0; k <= 12; k++) ray(f.right, h + (half * k) / 12);
      pts.push(f.right.x, f.right.y); g.lineStyle(3, GUN, 0.75).beginFill(GUN, 0.09).drawPolygon(pts).endFill();
    }
  }
  const left = leftOf(c), v = state.hover;
  if (left || v) {
    const max = room(doc, left), mid = (q) => [q.x + r.w / 2, q.y + r.h / 2], big = isZep(c), lead = big ? [p.x - r.x - r.w / 2, p.y - r.y - r.h / 2] : [0, 0], ghost = (q, turn = 0) => {
      const [x, y] = mid(q), a = ((h + turn) * Math.PI) / 180, u = [Math.sin(a), -Math.cos(a)], w = r.w * 0.42;
      if (big) { g.lineStyle(4, 0x12130f, 0.9).beginFill(0xe6dcc3, 0.5).drawPolygon(outline(hullPoints(doc, q, h + turn), 0)).endFill(); return; }
      g.lineStyle(4, 0x12130f, 0.9).beginFill(0xe6dcc3, 0.85).drawPolygon([x + u[0] * w, y + u[1] * w, x - u[0] * w * 0.7 - u[1] * w * 0.6, y - u[1] * w * 0.7 + u[0] * w * 0.6, x - u[0] * w * 0.35, y - u[1] * w * 0.35, x - u[0] * w * 0.7 + u[1] * w * 0.6, y - u[1] * w * 0.7 - u[0] * w * 0.6]).endFill(); };
    g.lineStyle(2, 0x12130f, 0.8).beginFill(0xc9a75a, 0.95); for (let k = 1; k <= max; k++) { const [x, y] = mid(ahead(doc, k)); g.drawCircle(x + lead[0], y + lead[1], s * (big ? 0.2 : 0.11)); } g.endFill();
    if (v && v.kind !== "ahead") { if (!turnBlocked(c, v.kind === "back")) { const m = moveOf(c), base = m.turn ? h - m.turn : h, t = v.kind === "back" ? 180 : Number(v.value); ghost(ahead(doc, 0), (m.turn === t ? base : base + t) - h); } }
    else if (max) ghost(ahead(doc, usual(c, max)));
  }
}
/** Outline of a set of points widened by d on every side, as squares are counted. */
function outline(points, d) {
  const all = points.flatMap((p) => [[p.x - d, p.y - d], [p.x + d, p.y - d], [p.x + d, p.y + d], [p.x - d, p.y + d]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => { const h = []; for (const q of list) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (q[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (q[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(q); } return h.slice(0, -1); };
  return [...half(all), ...half([...all].reverse())].flat();
}
const arms = (c) => isZep(c) ? c.actor.items.filter((i) => i.type === "subsystem" && i.system.hasAttack && !i.system.disabled && reach(i) > 0) : c.actor.items.filter((i) => i.type === "armament" && (!(i.system.ammo?.max > 0) || i.system.ammo.value > 0) && reach(i) > 0);

/* ------------------------------------------------ The bar at the top of the screen */
const STAR = '<svg class="wb-hstar" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21.5"/><path d="M24 5.5l4.15 12.79h13.44l-10.87 7.9 4.15 12.78L24 31.07l-10.87 7.9 4.15-12.78-10.87-7.9h13.44z"/></svg>';
function carousel(combat) {
  const gm = game.user.isGM, ready = isReady(combat), now = activeOf(combat), wait = missing(combat), seen = (combat.turns ?? [...combat.combatants]).filter((c) => gm || !c.hidden);
  const list = ready ? seen : [...seen].sort((a, b) => (b.initiative ?? -99) - (a.initiative ?? -99));
  const mine = now?.isOwner && isFlier(now) && now.token ? now : null;
  const nose = (c) => onNose(c);
  const card = (c) => {
    const s = c.actor?.system, bar = s?.structure ?? s?.health, side = Math.sign(c.token?.disposition ?? 0), on = now?.id === c.id, down = isDown(c);
    const shoot = mine && !on && !down && side && side !== Math.sign(mine.token.disposition) && c.token && rule("flightRules") && (c.initiative ?? 0) < (mine.initiative ?? 0) && arms(mine).some((i) => !(isBomb(i) && isPlane(c)) && sight(mine.token, c.token, i).ok);
    return `<li class="wb-turn ${on ? "on" : ""} ${down ? "down" : ""} ${side > 0 ? "ally" : side < 0 ? "foe" : ""}" data-c="${c.id}">${on ? STAR : ""}<button type="button" class="wb-tcard" data-h="look" title="${esc(c.name)}: show on the map"><img src="${esc(c.token?.texture?.src || c.img || c.actor?.img)}" alt=""><b>${c.initiative === null ? "?" : down ? "X" : Math.floor(c.initiative)}</b></button><span>${esc(c.name)}</span>${isPlane(c) && !down && c.getFlag?.(ID, "fled") ? '<em class="wb-flee" title="Attacked while escaping: it cannot turn on its next turn">Escaping</em>' : ""}${bar?.max ? `<i class="wb-hbar"><i style="width:${clamp((bar.value / bar.max) * 100, 0, 100)}%"></i></i>` : ""}${!ready && c.initiative === null && !down && c.isOwner ? `<button type="button" class="wb-hroll" data-h="roll" title="${nose(c) ? `${nose(c)} on your nose: +${nose(c)}. ` : ""}${eliteEdge(c.actor) ? "Elite pilot: +1. " : ""}Roll for turn order">Roll${nose(c) + eliteEdge(c.actor) ? ` +${nose(c) + eliteEdge(c.actor)}` : ""}</button>` : ""}${shoot ? `<button type="button" class="wb-haim" data-h="aim" title="In your sights. Click to target">In sights</button>` : ""}</li>`; };
  const btn = (h, icon, label, x = "") => `<button type="button" data-h="${h}" title="${label}" aria-label="${label}" ${x}><i class="fa-solid ${icon}"></i></button>`;
  const status = ready ? (now ? `${esc(now.name)}’s turn` : "Round over") : wait.length ? `Waiting for ${wait.length} ${wait.length === 1 ? "roll" : "rolls"}` : "Ready";
  return `<div class="wb-bar"><div class="wb-hround"><b>Round ${combat.round}</b><span>${status}</span></div><ol>${list.map(card).join("")}</ol><div class="wb-hctl">${gm ? btn("prev", "fa-backward-step", "Previous turn", ready ? "" : "disabled") : ""}${!ready && gm ? `<button type="button" data-h="rollrest">Roll the rest</button><button type="button" data-h="go">Start turns</button>` : ""}${ready && (gm || now?.isOwner) ? `<button type="button" class="wb-hend" data-h="next">End turn</button>` : ""}${gm ? `<button type="button" data-h="free" aria-pressed="${state.free}" class="${state.free ? "on" : ""}" title="Fire at anything, whatever the arc and the reach">Free fire</button><button type="button" data-h="private" aria-pressed="${rule("privateRolls")}" class="${rule("privateRolls") ? "on" : ""}" title="Players see a question mark in place of your rolls">Private rolls</button>${btn("stop", "fa-flag-checkered", "End the combat")}` : ""}</div></div>`;
}
/** The Defence picker: for the planes selected on the map, or else for the plane whose turn it is. Null when there is none of yours. */
function guard(deck) {
  const picked = (canvas?.tokens?.controlled ?? []).filter((t) => t.actor?.type === "plane" && t.actor.isOwner).map((t) => ({ name: t.document?.name ?? t.name, actor: t.actor }));
  const now = activeOf(game.combat), list = picked.length ? picked : deck && isPlane(now) ? [{ name: now.name, actor: now.actor }] : []; if (!list.length) return null;
  const one = list.length === 1 ? list[0].actor.system : null, same = list.every((x) => x.actor.system.stance === list[0].actor.system.stance);
  return { name: one ? list[0].name : `${list.length} planes`, other: !deck || !one || list[0].name !== deck.name, actors: list.map((x) => x.actor), stance: same ? list[0].actor.system.stance : "", choices: [["break", "Break", "The usual Defence: turn hard and stay in the fight"], ["escape", "Escape", "Harder to hit. If it is attacked, it cannot turn on its next turn"], ["shoot", "Shoot", "Easier to hit, but it is shooting at somebody too"], ["stunt", "Stunt", "A gamble: roll the Defence. Needs Performance 3 and no Trailing Smoke"]].map(([k, l, t]) => ({ k, l, t, v: one ? (k === "stunt" ? `1d6${one.defences.stunt < 0 ? "−" : "+"}${Math.abs(one.defences.stunt)}` : one.defences[k]) : "", off: k === "stunt" && !list.every((x) => x.actor.system.canStunt) })) };
}
/** What the cockpit panel shows, or null when nobody here is flying. */
function flightDeck(combat) {
  const c = activeOf(combat); if (!rule("flightRules") || !c?.isOwner || !isFlier(c) || !c.token) return null;
  const m = moveOf(c), left = leftOf(c), max = room(c.token, left), big = isZep(c); state.ahead = max ? usual(c, max) : null;
  return { flee: fleeing(c) && !m.turn ? (cornered(c) ? "edge" : "straight") : "", key: `${c.id}.${combat.round}.${speedOf(c)}`, name: c.name, speed: speedOf(c), speedText: speedText(c), flown: m.squares, max, sel: state.ahead ?? 0, turn: m.turn, big, sea: afloat(c.actor), busy: state.flying, stuck: big && c.actor.system.adrift,
    noTurn: turnBlocked(c, false), noBack: turnBlocked(c, true), canUndo: hasMoved(m), hand: m.hand, drift: driftOf(c), alt: altitude(combat, c), arc: state.arc };
}
function altimeter(combat) {
  const gm = game.user.isGM, planes = combat.combatants.filter((c) => isFlier(c) && !afloat(c.actor) && (gm || !c.hidden) && (isPlane(c) ? aloft(c) : !isDown(c))), wrecks = wrecksOf(combat).filter((t) => gm || !t.hidden), fell = (t) => t.getFlag(ID, "wreck").height; if (!planes.length && !wrecks.length) return "";
  const g = combat.groundRounds, own = planes.filter((c) => c.isOwner);
  if (g === null) return gm ? `<h4>Altitude</h4><p>Not set.</p><button type="button" data-h="alt" data-d="5">Start at 5</button>` : "";
  const top = Math.max(10, ...planes.map((c) => altitude(combat, c)), ...wrecks.map(fell));
  let sel = own.find((c) => c.id === state.sel) ?? own.find((c) => c.id === activeOf(combat)?.id) ?? own[0];
  const low = Math.min(...planes.filter(isPlane).map((c) => altitude(combat, c))), over = surfaceOf(sceneOf(combat)), low0 = own.filter((c) => isLow(combat, c)), pull = [sel, ...low0].find((c) => c && isLow(combat, c) && !groundRoll(combat, c) && (!mustLand(c) || over === "land"));
  const fates = low0.filter((c) => groundRoll(combat, c) || (mustLand(c) && over !== "land")).map((c) => [c, fateOf(combat, c)]).filter(([, f]) => f);
  const rows = []; for (let a = top; a >= 0; a--) rows.push(`<li class="${sel && altitude(combat, sel) === a ? "base" : ""} ${a === 0 ? "ground" : ""}"><b>${a}</b><span>${planes.filter((c) => altitude(combat, c) === a).map((c) => `<button type="button" class="${Math.sign(c.token?.disposition ?? 0) < 0 ? "foe" : "ally"} ${sel?.id === c.id ? "sel" : ""}" data-h="pick" data-c="${c.id}" title="${esc(c.name)}: altitude ${a}. Double-click to find it on the map"><img src="${esc(c.token?.texture?.src || c.actor.img)}" alt="${esc(c.name)}"></button>`).join("")}${wrecks.filter((t) => fell(t) === a).map((t) => `<button type="button" class="wb-wreck" data-h="pick" data-t="${t.id}" title="${esc(t.name)} is going down: altitude ${a}. Double-click to find it on the map"><img src="${esc(t.texture?.src)}" alt="${esc(t.name)}, going down"></button>`).join("")}</span></li>`);
  return `<h4 title="Drag to move">Altitude</h4>${gm ? `<button type="button" class="wb-cog ${state.cog ? "on" : ""}" data-h="cog" aria-expanded="${!!state.cog}" title="What is under this map" aria-label="What is under this map"><i class="fa-solid fa-gear"></i></button>${state.cog ? `<div class="wb-surface"><span>This map is over</span>${Object.entries(SURFACES).map(([k, [l, t, i]]) => `<button type="button" data-h="surface" data-k="${k}" class="${over === k ? "on" : ""}" aria-pressed="${over === k}" title="${t}"><i class="fa-solid ${i}"></i> ${l}</button>`).join("")}</div>` : ""}` : ""}<ol class="over-${over}">${rows.join("")}</ol><p>${low === Infinity ? "Zeppelins hold their height" : low ? `${low} ${low === 1 ? "round" : "rounds"} to the ground` : "At the ground!"}</p>${over === "land" ? "" : `<p class="wb-under"><i class="fa-solid ${SURFACES[over][2]}"></i> Over ${over === "water" ? "water" : "the Murk"}: nowhere to land</p>`}${fates.map(([c, f]) => `<p class="wb-fate ${f}"><b>${esc(c.name)}</b> ${FATES[f]} at the end of its turn</p>`).join("")}${pull ? `<button type="button" class="on" data-h="pull" data-c="${pull.id}">${mustLand(pull) ? "Land" : "Pull up"}: ${esc(pull.name)}</button>` : ""}${gm ? `<div class="wb-altrow"><span title="Zeppelins hold their height">All planes</span><button type="button" data-h="alt" data-d="-1" aria-label="Lower every plane">−</button><button type="button" data-h="alt" data-d="1" aria-label="Raise every plane">+</button></div>` : ""}${sel ? `<div class="wb-altrow"><span>${esc(sel.name)}</span><button type="button" data-h="climb" data-c="${sel.id}" data-d="-1" aria-label="Dive">−</button><button type="button" data-h="climb" data-c="${sel.id}" data-d="1" aria-label="Climb">+</button></div>` : ""}`;
}

let timer = null;
export const refreshHud = () => { clearTimeout(timer); timer = setTimeout(paint, 40); };
function box(id) {
  let e = document.getElementById(id); if (e) return e;
  e = document.createElement("div"); e.id = id; e.className = "wb-hud"; document.body.append(e);
  e.addEventListener("click", onClick);
  const over = (ev) => { const t = ev.target.closest?.("[data-kind]"), was = state.hover; state.hover = t && !t.disabled ? { kind: t.dataset.kind, value: t.dataset.value } : null; if (was?.kind !== state.hover?.kind || was?.value !== state.hover?.value) draw(); };
  for (const n of ["pointerover", "focusin", "pointerleave"]) e.addEventListener(n, over);
  if (id !== "wb-carousel") dragBox(e, id === "wb-altimeter" ? "h4" : ".cp-name");
  return e;
}
function dragBox(e, handle) {
  const key = e.id;
  try { const p = JSON.parse(localStorage.getItem(key)); if (p) Object.assign(e.style, { right: "auto", bottom: "auto", left: `${clamp(p[0], 0, innerWidth - 80)}px`, top: `${clamp(p[1], 0, innerHeight - 80)}px` }); } catch { /* first time */ }
  let d = null;
  e.addEventListener("pointerdown", (ev) => { if (!ev.target.closest(handle)) return; const r = e.getBoundingClientRect(); d = [ev.clientX - r.left, ev.clientY - r.top]; e.setPointerCapture(ev.pointerId); });
  e.addEventListener("pointermove", (ev) => { if (d) Object.assign(e.style, { right: "auto", bottom: "auto", left: `${ev.clientX - d[0]}px`, top: `${ev.clientY - d[1]}px` }); });
  e.addEventListener("pointerup", () => { if (!d) return; d = null; const r = e.getBoundingClientRect(); try { localStorage.setItem(key, JSON.stringify([r.left, r.top])); } catch { /* not kept */ } refreshHud(); });
}
function paint() {
  const combat = game.combat, on = combat?.started && combat.combatants.size > 0;
  if (!on) { state.free = false; state.ahead = null; }
  const turn = on ? `${combat.round}.${activeOf(combat)?.id}` : null; if (turn !== state.who) { state.who = turn; state.ahead = null; state.hover = null; }
  const slid = document.querySelector("#wb-carousel ol")?.scrollLeft ?? 0;
  for (const [id, html] of [["wb-carousel", on && rule("carousel") ? carousel(combat) : ""], ["wb-altimeter", on ? altimeter(combat) : ""]]) {
    if (!html) { document.getElementById(id)?.remove(); continue; }
    const e = box(id), key = e.contains(document.activeElement) ? document.activeElement.dataset?.h : null; e.innerHTML = html; if (key) e.querySelector(`[data-h="${key}"]`)?.focus();
  }
  const deck = on ? flightDeck(combat) : null, def = guard(deck);
  if (deck || def) { const e = box("wb-cockpit"); syncCockpit(e, deck, def, (n) => { state.ahead = n; draw(); paint(); }); parkPanel(e); } else document.getElementById("wb-cockpit")?.remove();
  const bar = document.getElementById("wb-carousel");
  if (bar) {
    fitBar(bar); slide(bar, slid, turn);
    // Sit beside the scene tabs when there is room, below them when there is not.
    const nav = document.querySelector("#scene-navigation-active")?.getBoundingClientRect(), r = bar.getBoundingClientRect();
    bar.style.top = nav?.width && nav.right > r.left - 8 ? `${Math.round(Math.max(8, nav.bottom + 8))}px` : "8px";
  }
  draw();
}
/** Until it is dragged somewhere else, the panel stands beside the sidebar, above the macro bar when they would touch. */
function parkPanel(e) {
  if (e.style.left) return;
  const r = (q) => { const b = document.querySelector(q)?.getBoundingClientRect(); return b?.width && b.height ? b : null; }, side = r("#sidebar"), hot = r("#hotbar");
  const right = side && side.left > innerWidth / 2 ? innerWidth - side.left + 14 : 14; let bottom = 14;
  if (hot && hot.right > innerWidth - right - e.offsetWidth && hot.top > innerHeight / 2) bottom = innerHeight - hot.top + 10;
  Object.assign(e.style, { right: `${Math.round(right)}px`, bottom: `${Math.round(bottom)}px` });
}
/** Use the room between Foundry's panels, and never cut a plane off: the cards get a row of their own when they need it, and that row scrolls sideways when it is still too short. */
function fitBar(bar) {
  const seen = (q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r?.width && r.height ? r : null; }, tools = seen("#scene-controls"), side = seen("#sidebar");
  let left = tools ? tools.right + 14 : 220, right = side && side.left > innerWidth / 2 ? innerWidth - side.left + 14 : 365;
  // Keep clear of the altitude gauge when it stands on the left.
  const gauge = seen("#wb-altimeter"); if (gauge && gauge.top < 320 && gauge.left < innerWidth / 3 && innerWidth - gauge.right - 10 - right >= 400) left = Math.max(left, gauge.right + 10);
  if (innerWidth - left - right < 340) left = right = 8;
  Object.assign(bar.style, { left: `${Math.round(left)}px`, right: `${Math.round(right)}px` });
  const inner = bar.querySelector(".wb-bar"), ol = inner.querySelector("ol");
  for (const step of ["", "stack"]) { inner.className = `wb-bar ${step}`; if (ol.scrollWidth <= ol.clientWidth + 1) break; }
}
/** The bar is drawn anew on every change: keep it where it was scrolled to. When the turn passes, bring the plane whose turn it is into view, with the one before it. */
let shown = null;
function slide(bar, left, turn) {
  const ol = bar.querySelector("ol"), on = ol.querySelector(".wb-turn.on"); ol.scrollLeft = left;
  if (on && turn !== shown) ol.scrollLeft += on.getBoundingClientRect().left - ol.getBoundingClientRect().left - 92;
  shown = turn;
  // The wheel moves it sideways too.
  ol.addEventListener("wheel", (ev) => { if (ev.shiftKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY) || ol.scrollWidth <= ol.clientWidth + 1) return; ev.preventDefault(); ol.scrollLeft += ev.deltaY; }, { passive: false });
}
let pressed = { key: null, at: 0 };
/** Bring the camera to a token and mark it for a moment. */
async function find(doc) {
  const o = doc?.object; if (!o) return say(`${doc?.name ?? "That plane"} is not on the scene you are viewing.`);
  if (!o.visible) return say(`${doc.name} is out of your sight.`);
  const to = saved(doc), s = sizeOf(doc); spotlight(o);
  await canvas.animatePan({ x: to.x + ((doc.width ?? 1) * s) / 2, y: to.y + ((doc.height ?? 1) * s) / 2, duration: 400 });
}
async function onClick(ev) {
  const t = ev.target.closest("[data-h]"); if (!t || t.disabled) return;
  const combat = game.combat, id = t.closest("[data-c]")?.dataset.c, c = id ? combat.combatants.get(id) : null, now = activeOf(combat);
  switch (t.dataset.h) {
    case "look": { const o = c.token?.object; if (o) { canvas.animatePan({ x: o.center.x, y: o.center.y, duration: 250 }); if (o.isOwner) o.control({ releaseOthers: true }); } return; }
    case "aim": return c.token?.object?.setTarget(true, { releaseOthers: true });
    case "roll": return isPlane(c) ? game.warbirds.dice.rollPlane(c.actor, "dogfighting", { fast: ev.shiftKey }) : combat.rollInitiative([c.id]);
    case "rollrest": { const w = missing(combat), npc = w.filter((x) => !x.hasPlayerOwner); return combat.rollInitiative((npc.length ? npc : w).map((x) => x.id)); }
    case "go": return checkReady(combat, true);
    case "next": if (state.flying) return; state.ahead = null; return combat.nextTurn();
    case "prev": state.ahead = null; return combat.previousTurn();
    case "stop": return combat.endCombat();
    case "free": state.free = !state.free; return paint();
    case "stance": { const g = guard(game.combat?.started ? flightDeck(game.combat) : null); if (g) for (const a of g.actors) await a.update({ "system.stance": t.dataset.k }); return refreshHud(); }
    case "private": return game.settings.set(ID, "privateRolls", !rule("privateRolls"));
    case "arc": state.arc = !state.arc; return paint();
    case "ahead": return fly(now.token, "ahead", state.ahead);
    case "turn": return fly(now.token, "turn", t.dataset.value);
    case "back": return fly(now.token, "back");
    case "undo": return state.flying ? undefined : undo(now);
    case "pick": {
      // The gauge is drawn anew after the first click, so the browser would not report a double click.
      const key = id ?? t.dataset.t, twice = pressed.key === key && Date.now() - pressed.at < 450; pressed = { key, at: twice ? 0 : Date.now() };
      if (c?.isOwner) { state.sel = id; paint(); }
      return twice ? find(c?.token ?? wrecksOf(combat).find((w) => w.id === key)) : undefined;
    }
    case "pull": return game.warbirds.dice.rollPlane(c.actor, mustLand(c) ? "landing" : "pullup", { fast: ev.shiftKey });
    case "cog": state.cog = !state.cog; return paint();
    case "surface": return game.user.isGM ? sceneOf(combat)?.setFlag(ID, "surface", t.dataset.k) : undefined;
    case "climb": { return c.setFlag(ID, "height", clamp(altitude(combat, c) + Number(t.dataset.d), 0, TOP)); }
    case "alt": return combat.groundRounds === null ? combat.setFlag(ID, "ground", Number(t.dataset.d)) : setHeights(combat, (h) => h + Number(t.dataset.d));
  }
}

export function flightSettings() {
  game.settings.register(ID, "privateRolls", { name: "Private rolls", scope: "client", config: false, type: Boolean, default: false, onChange: () => { refreshHud(); try { ui.controls?.render?.({ reset: true }); } catch { /* the toolbar is not up yet */ } } });
  const reg = (k, name, hint, type, def, extra = {}) => game.settings.register(ID, k, { name, hint, scope: "world", config: true, type, default: def, onChange: refreshHud, ...extra });
  reg("flightRules", "Flight rules on the map", "In combat, planes move from the cockpit panel, never stand still, and fire only at what is ahead of the nose and in reach. House rule of this table, not from the book.", Boolean, true);
  reg("arcWidth", "Firing arc for guns and rockets, in degrees", "How wide the area ahead of the nose is, in total. 25 means 12.5 degrees to each side.", Number, 25, { range: { min: 5, max: 180, step: 5 } });
  reg("missileArc", "Firing arc for missiles, in degrees", "The same for guided missiles, which can turn toward the target.", Number, 45, { range: { min: 5, max: 180, step: 5 } });
  reg("startAltitude", "Starting altitude", "Rounds to the ground when a fight between planes begins. 0 leaves it for the GM to set.", Number, 5, { range: { min: 0, max: 10, step: 1 } });
  reg("carousel", "Turn carousel", "Shows the turn order across the top of the screen during combat.", Boolean, true, { scope: "client" });
}
export function registerFlight() {
  CONFIG.Combat.fallbackTurnMarker = `systems/${ID}/assets/ui/turn-star.svg`;
  Hooks.on("preUpdateToken", beforeHand); Hooks.on("updateToken", byHand);
  // The same switch on the token toolbar, for rolls outside a fight.
  Hooks.on("getSceneControlButtons", (controls) => {
    const t = controls.tokens?.tools; if (!t || !game.user.isGM) return;
    t.wbPrivate = { name: "wbPrivate", title: "Private rolls: players see a question mark", icon: "fa-solid fa-eye-slash", order: Object.keys(t).length + 1, toggle: true, active: rule("privateRolls"), onChange: (ev, on) => game.settings.set(ID, "privateRolls", !!on) };
  });
  addEventListener("resize", refreshHud); Hooks.on("collapseSidebar", () => setTimeout(refreshHud, 350));
  for (const h of ["createCombat", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant", "deleteCombatant", "updateActor", "createItem", "updateItem", "deleteItem", "updateToken", "updateScene", "canvasReady", "renderSceneNavigation", "controlToken", "deleteToken"]) Hooks.on(h, refreshHud);
  for (const h of ["createCombatant", "updateCombatant", "deleteCombatant"]) Hooks.on(h, (c) => checkReady(c.combat ?? c.parent));
  // A player can end the last turn of the round; the GM's client then does the new round's bookkeeping.
  Hooks.on("updateCombat", (combat, changes, options, user) => {
    if (!game.users.activeGM?.isSelf) return;
    if (changes.round > 1 && !game.users.get(user)?.isGM && options?.direction !== -1 && !isReady(combat)) return combat.newRound();
    if (changes.round === 1) checkReady(combat);
  });
}
