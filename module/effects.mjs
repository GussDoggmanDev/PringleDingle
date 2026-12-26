/* Smoke, fire and explosions on the map. Drawn on each screen from the condition of the tokens: nothing is saved or sent. */
import { ID } from "./config.mjs";
const LIMIT = 700, get = (ns, k, d) => { try { return game.settings.get(ns, k) ?? d; } catch { return d; } };
let layer = null, bits = [], looks = null, seen = new Map(), clock = 0, check = 0;
const rnd = (a, b) => a + Math.random() * (b - a);

/** Soft round sprites, painted once. */
function paintLooks() {
  const make = (stops, n = 64) => { const c = document.createElement("canvas"); c.width = c.height = n; const x = c.getContext("2d"), g = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2); for (const [at, col] of stops) g.addColorStop(at, col); x.fillStyle = g; x.fillRect(0, 0, n, n); return PIXI.Texture.from(c); };
  const ring = () => { const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 48, 64, 64, 63); g.addColorStop(0, "rgba(255,240,205,0)"); g.addColorStop(0.75, "rgba(255,240,205,.85)"); g.addColorStop(1, "rgba(255,240,205,0)"); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return PIXI.Texture.from(c); };
  // Smoke is a cluster of soft balls, so a puff has a ragged edge.
  const puff = () => { const c = document.createElement("canvas"); c.width = c.height = 96; const x = c.getContext("2d"); for (let i = 0; i < 9; i++) { const a = (i * Math.PI * 2) / 8, d = i === 8 ? 0 : 19, px = 48 + Math.cos(a) * d, py = 48 + Math.sin(a) * d, r = i % 2 ? 23 : 28, g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, "rgba(255,255,255,.5)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 96, 96); } return PIXI.Texture.from(c); };
  return { puff: puff(), ring: ring(), fire: make([[0, "rgba(255,252,220,1)"], [0.3, "rgba(255,200,80,.95)"], [0.65, "rgba(226,88,24,.6)"], [1, "rgba(120,20,5,0)"]]), spark: make([[0, "rgba(255,255,235,1)"], [0.5, "rgba(255,190,80,.9)"], [1, "rgba(255,120,20,0)"]], 24) };
}
/** One sprite: from size a to b over its life, drifting by v a second. */
function add(look, o) {
  if (!layer || bits.length >= LIMIT) return;
  const s = new PIXI.Sprite(looks[look]); s.anchor.set(0.5); s.position.set(o.x, o.y); s.rotation = o.turn ?? rnd(0, 6.28); s.tint = o.tint ?? 0xffffff; s.alpha = 0; if (o.glow) s.blendMode = PIXI.BLEND_MODES.ADD;
  layer.addChild(s); bits.push({ s, t: -(o.wait ?? 0), life: o.life, a: o.a, b: o.b, vx: o.vx ?? 0, vy: o.vy ?? 0, drag: o.drag ?? 0, alpha: o.alpha ?? 1, spin: o.spin ?? 0, tex: s.texture.width });
}
function move(dt) {
  bits = bits.filter((p) => {
    p.t += dt; if (p.t < 0) return true;
    const k = p.t / p.life; if (k >= 1 || p.s.destroyed) { if (!p.s.destroyed) p.s.destroy(); return false; }
    p.s.x += p.vx * dt; p.s.y += p.vy * dt; const f = Math.max(0, 1 - p.drag * dt); p.vx *= f; p.vy *= f; p.s.rotation += p.spin * dt;
    p.s.scale.set((p.a + (p.b - p.a) * (1 - (1 - k) ** 2)) / p.tex); p.s.alpha = p.alpha * Math.min(1, k * 9) * (1 - k) ** 0.8; return true;
  });
}

/** How badly it burns: 0 nothing, 1 grey smoke at −3, 2 thick smoke, 3 black smoke and fire. */
export function burning(actor) {
  const s = actor?.system; if (!(actor?.type === "plane" || (actor?.type === "vehicle" && ["airship", "zeppelin", "ship"].includes(s.kind)))) return 0;
  return s.stateKey === "gone" || s.stateKey === "out" ? 3 : s.stateKey === "down" ? 2 : s.penalty <= -3 ? 1 : 0;
}
const axis = (t) => { const a = (((t.document.rotation ?? 0) + Number(t.actor.system.nose ?? 180)) * Math.PI) / 180; return [Math.sin(a), -Math.cos(a)]; };
/** Where the smoke comes out: the engine of a plane, somewhere along the hull of a ship. */
function source(t) {
  const [ux, uy] = axis(t), plane = t.actor.type === "plane", l = t.w * (plane ? 0.2 : rnd(-0.32, 0.32)), q = plane ? rnd(-0.05, 0.05) * t.w : rnd(-0.03, 0.03) * t.w;
  return { x: t.center.x + ux * l - uy * q, y: t.center.y + uy * l + ux * q, ux, uy };
}
const TINT = [0, 0xb9b6ab, 0x6d6a62, 0x24221f];
function smoke(t, level, dt) {
  const plane = t.actor.type === "plane", g = canvas.grid?.size ?? 100, unit = plane ? t.w / 2 : g * 1.3; t._wbSmoke = (t._wbSmoke ?? 0) + dt * [0, 7, 12, 17][level] * (plane ? 1 : 1.4);
  while (t._wbSmoke >= 1) {
    t._wbSmoke--; const p = source(t), wind = (plane ? rnd(1.1, 1.7) : rnd(0.25, 0.5)) * g, side = rnd(-0.18, 0.18) * g;
    add("puff", { x: p.x, y: p.y, tint: TINT[level], a: unit * 0.32, b: unit * rnd(1, 1.5) * (1 + level * 0.12), life: rnd(1.3, 2) + level * 0.15, vx: -p.ux * wind - p.uy * side, vy: -p.uy * wind + p.ux * side, alpha: [0, 0.42, 0.6, 0.78][level], spin: rnd(-0.6, 0.6) });
    if (level === 3 && Math.random() < 0.75) add("fire", { x: p.x + rnd(-0.06, 0.06) * unit, y: p.y + rnd(-0.06, 0.06) * unit, a: unit * 0.5, b: unit * 0.12, life: rnd(0.22, 0.42), vx: -p.ux * wind * 1.2, vy: -p.uy * wind * 1.2, glow: true });
  }
}
/** One burst of the size given, in pixels. */
function burst(x, y, size, wait = 0, calm = false) {
  // Smoke lies under the fire and takes over as the fire dies.
  for (let i = 0; i < 24; i++) { const a = rnd(0, 6.28), r = rnd(0.1, 0.6) * size, v = rnd(0.25, 1.1) * size; add("puff", { x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, tint: [0x24221f, 0x3b3732, 0x5d574e][i % 3], a: size * 0.45, b: size * rnd(1, 1.7), life: rnd(1.5, 3), wait: wait + rnd(0.12, 0.4), vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 1.5, alpha: 0.6, spin: rnd(-0.7, 0.7) }); }
  add("ring", { x, y, a: size * 0.4, b: size * 2.5, life: 0.4, wait, alpha: calm ? 0.25 : 0.55 });
  if (!calm) add("fire", { x, y, a: size * 0.8, b: size * 2.2, life: 0.3, wait, glow: true });
  for (let i = 0; i < 22; i++) { const a = rnd(0, 6.28), v = rnd(0.1, 1.9) * size; add("fire", { x, y, a: size * rnd(0.35, 0.6), b: size * rnd(0.45, 0.85), life: rnd(0.45, 1.15), wait: wait + rnd(0, 0.16), vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 2.6, tint: [0xffffff, 0xffc27a, 0xff8a4a][i % 3], alpha: calm ? 0.45 : 0.85, glow: i % 2 === 0 }); }
  for (let i = 0; i < 26; i++) { const a = rnd(0, 6.28), v = rnd(1.4, 4) * size; add("spark", { x, y, a: size * rnd(0.08, 0.15), b: size * 0.03, life: rnd(0.5, 1.15), wait: wait + 0.03, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 1.9, glow: true }); }
}
/** The end of a craft. A long hull goes up in several places, one after the other. */
export function explode(t) {
  if (!layer || !t?.center) return;
  const calm = !!get("core", "photosensitiveMode", false), g = canvas.grid?.size ?? 100;
  if (t.actor.type === "plane") return burst(t.center.x, t.center.y, t.w * 0.62, 0, calm);
  const [ux, uy] = axis(t), n = Math.min(6, Math.max(2, Math.round(t.w / g / 2))), size = Math.min(g * 2.4, t.w * 0.3);
  for (let i = 0; i < n; i++) { const l = t.w * (n > 1 ? -0.34 + (0.68 * i) / (n - 1) : 0); burst(t.center.x + ux * l, t.center.y + uy * l, size * rnd(0.75, 1.1), i === Math.floor(n / 2) ? 0 : rnd(0.15, 1.1), calm); }
}

/** A wreck hit the ground. Its token is already gone, so the place comes from the document. */
export function explodeAt(doc) {
  if (!layer || layer.destroyed || !get(ID, "effects", true) || doc.parent?.id !== canvas.scene?.id || (doc.hidden && !game.user.isGM)) return;
  const g = canvas.grid?.size ?? 100, src = doc._source ?? doc, w = (doc.width ?? 1) * g, at = { x: src.x + w / 2, y: src.y + ((doc.height ?? 1) * g) / 2 };
  if (!game.user.isGM && canvas.visibility?.testVisibility?.(at, { tolerance: w / 2 }) === false) return;
  burst(at.x, at.y, w * 0.85, 0, !!get("core", "photosensitiveMode", false));
}

/** One frame. dt is in seconds. */
export function frame(dt) {
  if (!layer || layer.destroyed) return;
  const on = get(ID, "effects", true); clock += dt; layer.visible = on; if (!on) return;
  const look = clock >= check; if (look) check = clock + 0.15;
  for (const t of canvas.tokens?.placeables ?? []) {
    if (!t.actor || t.destroyed) continue;
    if (look) {
      const now = t.actor.system.stateKey, was = seen.get(t.id); seen.set(t.id, now); t._wbBurn = burning(t.actor);
      if (was !== undefined && was !== "gone" && now === "gone" && t._wbBurn && t.visible) explode(t);
    }
    if (t._wbBurn && t.visible) smoke(t, t._wbBurn, dt);
  }
  move(dt);
}
const tick = () => frame(Math.min(0.1, (canvas.app.ticker.deltaMS ?? 16) / 1000));
function stop() { canvas?.app?.ticker?.remove(tick); if (layer && !layer.destroyed) layer.destroy({ children: true }); layer = null; bits = []; seen = new Map(); }
/** Start on a map. What is already wrecked there does not blow up again. */
export function start() {
  stop(); if (typeof PIXI === "undefined" || !canvas?.interface) return;
  looks ??= paintLooks(); layer = new PIXI.Container(); layer.eventMode = "none"; layer.interactiveChildren = false; canvas.interface.addChildAt(layer, 0); clock = check = 0; canvas.app.ticker.add(tick);
}
export function registerEffects() {
  game.settings.register(ID, "effects", { name: "Smoke and explosions", hint: "Damaged planes trail smoke, and they explode when they are destroyed. Only for you.", scope: "client", config: true, type: Boolean, default: true });
  Hooks.on("canvasReady", start); Hooks.on("canvasTearDown", stop);
}
