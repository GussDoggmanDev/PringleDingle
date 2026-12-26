/* Marks over tokens: a turning reticle in the colour of each player who targets it, and a short highlight for a plane looked up on the gauge. Drawn on each screen; nothing is saved or sent. */
import { ID } from "./config.mjs";
const on = () => { try { return game.settings.get(ID, "reticle"); } catch { return true; } };
const INK = 0x12130f, GOLD = 0xffe08a, SPIN = 0.7, SHOW = 2.2;
let layer = null, marks = new Map(), spots = [];
const sizeOf = (t) => Math.max(t.w, t.h), grid = () => canvas.grid?.size ?? 100;

/** Four arcs with a gap between them, four long hairs pointing in, and small ticks along the ring. First in ink, wider, so that it reads on any map. */
function drawReticle(g, r, color) {
  const w = Math.max(3, grid() * 0.05), at = (a, d) => [Math.cos(a) * d, Math.sin(a) * d];
  for (const [line, col, alpha] of [[w * 2.1, INK, 0.65], [w, color, 1]]) {
    for (let i = 0; i < 4; i++) {
      const mid = (i * Math.PI) / 2, a = mid + 0.2, b = mid + Math.PI / 2 - 0.2, q = mid + Math.PI / 4;
      g.lineStyle(line, col, alpha); g.moveTo(...at(a, r)); g.arc(0, 0, r, a, b);
      g.moveTo(...at(mid, r * 1.16)); g.lineTo(...at(mid, r * 0.74));
      g.lineStyle(line * 0.6, col, alpha * 0.9); g.moveTo(...at(q - 0.28, r * 0.87)); g.arc(0, 0, r * 0.87, q - 0.28, q + 0.28);
      for (const k of [-0.36, 0, 0.36]) { g.moveTo(...at(q + k, r)); g.lineTo(...at(q + k, r * (k ? 1.06 : 1.1))); }
    }
  }
}
function drawSpot(g, r) { const w = Math.max(3, grid() * 0.06); for (const [line, col, alpha] of [[w * 2.2, INK, 0.6], [w, GOLD, 1]]) { g.lineStyle(line, col, alpha); g.drawCircle(0, 0, r); } }

/** Show where a token is, for a moment. */
export function spotlight(t) {
  if (!layer || layer.destroyed) return; const g = new PIXI.Graphics(); drawSpot(g, 100); layer.addChild(g); spots.push({ g, t, at: 0 });
}
/** One frame. dt is in seconds. */
export function frame(dt) {
  if (!layer || layer.destroyed) return;
  const live = new Set(), show = on();
  for (const t of canvas.tokens?.placeables ?? []) {
    if (t.destroyed) continue;
    const users = show && t.visible ? [...(t.targeted ?? [])] : [];
    // Foundry's own four arrows would sit inside the reticle.
    if (t.targetArrows) t.targetArrows.renderable = !show;
    users.forEach((u, i) => {
      const key = `${t.id}.${u.id}`, color = Number(u.color) || GOLD, r = sizeOf(t) * 0.62 * (1 + i * 0.42), look = `${color}.${Math.round(r)}`; live.add(key);
      let m = marks.get(key); if (!m) { m = { g: new PIXI.Graphics(), age: 0, look: "" }; layer.addChild(m.g); marks.set(key, m); }
      if (m.look !== look) { m.g.clear(); drawReticle(m.g, r, color); m.look = look; }
      m.age += dt; const k = Math.min(1, m.age / 0.35), ease = 1 - (1 - k) ** 3;
      // It closes in on the target, then keeps turning. A second player's reticle is outside the first and turns the other way.
      m.g.position.set(t.center.x, t.center.y); m.g.rotation += dt * (i % 2 ? -SPIN : SPIN) * (1 + (1 - ease) * 6); m.g.scale.set(1.7 - 0.7 * ease); m.g.alpha = ease;
    });
  }
  for (const [key, m] of marks) if (!live.has(key)) { m.g.destroy(); marks.delete(key); }
  spots = spots.filter((s) => {
    s.at += dt; if (s.at >= SHOW || s.t.destroyed || !s.t.visible) { s.g.destroy(); return false; }
    const k = s.at / SHOW, close = Math.max(0, 1 - s.at / 0.45), r = sizeOf(s.t) * (0.66 + close * 1.5 + 0.05 * Math.sin(s.at * 9));
    s.g.position.set(s.t.center.x, s.t.center.y); s.g.scale.set(r / 100); s.g.alpha = k > 0.75 ? (1 - k) * 4 : 1; return true;
  });
}
const tick = () => frame(Math.min(0.1, (canvas.app.ticker.deltaMS ?? 16) / 1000));
function stop() { canvas?.app?.ticker?.remove(tick); if (layer && !layer.destroyed) layer.destroy({ children: true }); layer = null; marks = new Map(); spots = []; }
export function start() {
  stop(); if (typeof PIXI === "undefined" || !canvas?.interface) return;
  layer = new PIXI.Container(); layer.eventMode = "none"; layer.interactiveChildren = false; canvas.interface.addChild(layer); canvas.app.ticker.add(tick);
}
export function registerReticle() {
  game.settings.register(ID, "reticle", { name: "Turning target reticle", hint: "A big reticle in the player's colour turns around every token that player targets. Only for your screen.", scope: "client", config: true, type: Boolean, default: true });
  Hooks.on("canvasReady", start); Hooks.on("canvasTearDown", stop);
}
