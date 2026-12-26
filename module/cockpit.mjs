/* The cockpit panel: how the plane whose turn it is moves. Built once a turn, then only its needles, lamps and buttons change. */
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
const pt = (deg, r) => { const a = (deg * Math.PI) / 180; return [(100 + Math.sin(a) * r).toFixed(1), (100 - Math.cos(a) * r).toFixed(1)]; };
const SWEEP = 270, angle = (n, top) => -SWEEP / 2 + (SWEEP * n) / Math.max(1, top);
const screws = [[13, 13], [187, 13], [13, 187], [187, 187]].map(([x, y], i) => `<g transform="translate(${x} ${y}) rotate(${[20, 75, -35, 50][i]})"><circle r="7.5" class="cp-screw"/><path d="M-5.6 0H5.6" class="cp-slot"/></g>`).join("");
const gauge = (inside, attrs = "") => `<svg viewBox="0 0 200 200" ${attrs}>${screws}<circle cx="100" cy="100" r="95" class="cp-rim"/><circle cx="100" cy="100" r="87" class="cp-ring"/><circle cx="100" cy="100" r="82" class="cp-face"/>${inside}<path d="M30 78A74 74 0 0 1 100 26" class="cp-glass"/></svg>`;
const tick = (deg, a, b, cls = "") => { const [x1, y1] = pt(deg, a), [x2, y2] = pt(deg, b); return `<path d="M${x1} ${y1}L${x2} ${y2}" class="cp-tick ${cls}"/>`; };
const hand = (cls, d) => `<g class="cp-hand ${cls}"><path d="${d}"/></g>`;

function speedDial(d) {
  const top = Math.max(1, d.speed), step = top <= 12 ? 1 : top <= 24 ? 2 : 5; let o = "";
  for (let n = 0; n <= top; n++) { const big = n % step === 0, a = angle(n, top); o += tick(a, big ? 66 : 71, 79, big ? "big" : ""); if (big) { const [x, y] = pt(a, 54); o += `<text x="${x}" y="${y}" class="cp-num">${n}</text>`; } }
  // Where the turns open.
  for (const n of d.big ? [2] : [2, 5]) if (n <= top) { const a = angle(n, top); o += `<path d="M100 14l-6-10h12z" class="cp-gate" transform="rotate(${a} 100 100) translate(0 9)"/>`; }
  return gauge(`${o}<text x="100" y="139" class="cp-word less">SQUARES</text><text x="100" y="154" class="cp-small">AHEAD</text>${hand("flown", "M96 100L98 58h4l2 42z")}${hand("aim", "M95 112L97.6 34L100 28l2.4 6L105 112z")}<circle cx="100" cy="100" r="8" class="cp-hub"/>`, `class="cp-dial cp-speed" role="slider" tabindex="0" aria-label="Squares to fly ahead" data-kind="ahead"`);
}
function turnDial(d) {
  const o = [-90, -45, 0, 45, 90].map((a) => tick(a, 64, 78, "big")).join("") + [-67.5, -22.5, 22.5, 67.5].map((a) => tick(a, 71, 78)).join("");
  return gauge(`${o}<text x="50" y="124" class="cp-letter">L</text><text x="150" y="124" class="cp-letter">R</text><text x="100" y="146" class="cp-word">TURN</text><text x="100" y="161" class="cp-small">45°</text>${hand("heading", "M100 26l9 17h-6V100h-6V43h-6z")}${d.sea ? '<path d="M100 80c6 7 8 14 8 22v18h-16v-18c0-8 2-15 8-22z M96 100h8v10h-8z" class="cp-plane"/>' : '<path d="M100 88l4 9 21 9v5l-21-4-1 11 6 5v3l-9-2-9 2v-3l6-5-1-11-21 4v-5l21-9z" class="cp-plane"/>'}`, `class="cp-dial cp-turn" aria-hidden="true"`);
}
function altDial() {
  let o = ""; for (let n = 0; n <= 15; n++) { const a = angle(n, 15); o += tick(a, n % 5 ? 68 : 60, 78, n % 5 ? "" : "big"); if (n % 5 === 0) { const [x, y] = pt(a, 45); o += `<text x="${x}" y="${y}" class="cp-num">${n}</text>`; } }
  return gauge(`${o}<text x="100" y="152" class="cp-word">ALT</text>${hand("alt", "M95 110L97 40L100 30l3 10L105 110z")}<circle cx="100" cy="100" r="9" class="cp-hub"/>`, `class="cp-dial cp-alt" aria-hidden="true"`);
}
/** One lamp for each square of speed, along the arch. */
function lamps(d) {
  const n = Math.min(24, d.speed), spread = Math.min(104, n * 9);
  return Array.from({ length: n }, (_, i) => { const a = ((n > 1 ? -spread / 2 + (spread * i) / (n - 1) : 0) * Math.PI) / 180; return `<i class="cp-lamp" style="left:${(50 + Math.sin(a) * 51).toFixed(2)}%;top:${(92 - Math.cos(a) * 97).toFixed(1)}px;transform:translate(-50%,-50%) rotate(${((a * 180) / Math.PI * 0.62).toFixed(1)}deg)"></i>`; }).join("");
}
const drum = '<span class="cp-drum"><b></b></span>';
const button = (h, extra, icon, label) => `<button type="button" data-h="${h}" ${extra}><i class="fa-solid ${icon}" aria-hidden="true"></i><span>${label}</span></button>`;

const picker = '<div class="cp-guard"><button type="button" class="cp-shield" data-cp="guard"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i></button><small></small><div class="cp-stances"></div></div>';
/** Only a plane selected, and not its turn: just its name and the Defence picker. */
function buildLite(e) { e.innerHTML = `<div class="cp-in"><div class="cp-plate"><div class="cp-name" title="Drag to move the panel"><b></b></div>${picker}</div></div>`; e.dataset.key = "lite"; }
let tucked = false; try { tucked = !!localStorage.getItem("wb-guard-tuck"); } catch { /* open */ }
/** Tucked away, the picker is nothing but a small shield. */
function tuck(e, g) {
  e.classList.toggle("tucked", tucked); const b = e.querySelector(".cp-shield"), now = g.choices.find((c) => c.k === g.stance)?.l ?? "mixed";
  b.title = tucked ? `Defence of ${g.name}: ${now}. Click to change it` : "Shrink to a shield"; b.setAttribute("aria-label", b.title); b.setAttribute("aria-expanded", !tucked);
}
/** The small panel shrinks onto its shield, which does not move from under the pointer. Opened again, the panel goes back to where it was. */
function stay(e, at) {
  if (at && e.classList.contains("lite")) { e._was = e.style.cssText; Object.assign(e.style, { left: `${Math.round(at.left)}px`, top: `${Math.round(at.top)}px`, right: "auto", bottom: "auto" }); }
  else if (!at && e._was !== undefined) { e.style.cssText = e._was; delete e._was; }
}
function syncGuard(e, g, alone) {
  const row = e.querySelector(".cp-guard"); row.hidden = !g; if (!g) return;
  e._guard = g; tuck(e, g);
  if (!e.dataset.guarded) { e.dataset.guarded = 1; e.addEventListener("click", (ev) => { if (!ev.target.closest(".cp-shield")) return; const at = ev.target.closest(".cp-shield").getBoundingClientRect(); tucked = !tucked; stay(e, tucked ? at : null); try { localStorage.setItem("wb-guard-tuck", tucked ? "1" : ""); } catch { /* not kept */ } tuck(e, e._guard); }); }
  row.querySelector("small").textContent = alone ? "Defence" : g.other ? `Defence of ${g.name}` : "Defence";
  const box = row.querySelector(".cp-stances"), html = g.choices.map((c) => `<button type="button" data-h="stance" data-k="${c.k}" aria-pressed="${g.stance === c.k}" class="${g.stance === c.k ? "on" : ""}" title="${esc(c.t)}" ${c.off && g.stance !== c.k ? "disabled" : ""}><span>${c.l}</span>${c.v === "" ? "" : `<b>${c.v}</b>`}</button>`).join("");
  if (box._html !== html) { const k = box.contains(document.activeElement) ? document.activeElement.dataset.k : ""; box.innerHTML = html; box._html = html; if (k) box.querySelector(`[data-k="${k}"]`)?.focus(); }
}
function build(e, d) {
  e.innerHTML = `<div class="cp-in"><div class="cp-lamps" aria-hidden="true">${lamps(d)}</div><div class="cp-plate"><div class="cp-name" title="Drag to move the panel"><b>${esc(d.name)}</b></div><button type="button" class="cp-fold" data-cp="fold"></button>
    <div class="cp-row"><div class="cp-cell">${speedDial(d)}<div class="cp-step"><button type="button" data-cp="less" aria-label="One square less">−</button><button type="button" data-cp="more" aria-label="One square more">+</button></div></div>
      <div class="cp-mid">${altDial()}<small class="cp-to">${d.sea ? "TO SAIL" : "TO FLY"}</small><div class="cp-count" role="status"><span class="cp-drums">${drum}${drum}</span></div><button type="button" class="cp-fly" data-h="ahead" data-kind="ahead"><b>${d.sea ? "SAIL" : "FLY"}</b></button></div>
      <div class="cp-cell">${turnDial(d)}</div></div>
    <div class="cp-turns">${button("turn", 'class="cp-pill" data-kind="turn" data-value="-45"', "fa-arrow-up cp-l", "Left")}${button("back", 'class="cp-pill" data-kind="back"', "fa-arrow-rotate-left", "Full turn")}${button("turn", 'class="cp-pill" data-kind="turn" data-value="45"', "fa-arrow-up cp-r", "Right")}</div>
    <p class="cp-placard"></p>${picker}
    <div class="cp-foot"><button type="button" class="cp-switch" data-h="arc"><i></i><span>${d.big ? "Gun reach" : "Firing arc"}</span></button><button type="button" data-h="undo">Take back</button><button type="button" class="wb-hend" data-h="next">End turn</button></div></div></div>`;
  e.dataset.key = d.key;
}
const squares = (n) => `${n} ${n === 1 ? "square" : "squares"}`;
function placard(d) {
  if (d.stuck) return "Every engine is out: adrift, and unable to move.";
  if (d.flee === "straight") return "Escaping: it was attacked, so no turns this time. Fly straight.";
  if (d.flee === "edge") return "Escaping, but the edge of the map is ahead: it may turn.";
  if (d.turn) return "Turned. Press the lit button to straighten out, or end the turn.";
  if (d.drift) return `Set the squares and fly. End the turn now and it flies ${d.drift} ahead by itself.`;
  if (d.noTurn && d.flown < 2) return d.flown ? `${squares(d.flown)} flown. ${2 - d.flown} more to turn.` : d.hand ? "Placed by hand. You can still fly from here." : "Set the squares and fly.";
  if (d.big) return `${squares(d.flown)} flown. You can turn now.`;
  return !d.noBack ? `${squares(d.flown)} flown. Every turn is open.` : d.flown < 5 ? `${squares(d.flown)} flown. You can turn now; a full turn needs 5.` : `${squares(d.flown)} flown. You can turn now.`;
}
/** Ships sail. */
const sea = (d, t) => (d.sea ? t.replace(/\bflown\b/g, "sailed").replace(/\bfly\b/g, "sail").replace(/\bFly\b/g, "Sail") : t);
/** Bring the panel up to date. pick(n) is called when another number of squares is chosen. */
export function syncCockpit(e, d, g, pick) {
  e.classList.toggle("lite", !d);
  if (!d) { if (e.dataset.key !== "lite") buildLite(e); e.classList.remove("folded"); e.querySelector(".cp-name b").textContent = g.name; return syncGuard(e, g, true); }
  stay(e, null);
  if (e.dataset.key !== d.key) build(e, d);
  e._deck = d; e._pick = pick; syncGuard(e, g, false);
  const q = (s) => e.querySelector(s), turnTo = (s, a) => (q(s).style.transform = `rotate(${a}deg)`), total = d.flown + d.sel, can = d.max > 0 && !d.busy;
  turnTo(".aim", angle(total, d.speed)); turnTo(".flown", angle(d.flown, d.speed)); turnTo(".heading", d.turn === 180 ? 180 : d.turn); turnTo(".alt", angle(d.alt ?? 0, 15)); q(".cp-alt").classList.toggle("off", d.alt === null);
  e.querySelectorAll(".cp-lamp").forEach((l, i) => { l.className = `cp-lamp ${i < d.flown ? "lit" : i < total ? "warm" : ""}`; });
  const dial = q(".cp-speed"); for (const [k, v] of Object.entries({ valuemin: can ? 1 : 0, valuemax: d.max, valuenow: d.sel, valuetext: `${squares(d.sel)} of ${d.max}`, disabled: !can })) dial.setAttribute(`aria-${k}`, v); dial.classList.toggle("off", !can);
  [...String(d.sel).padStart(2, "0").slice(-2)].forEach((n, i) => { e.querySelectorAll(".cp-drum b")[i].textContent = n; }); q(".cp-count").title = `${squares(d.sel)} to ${d.sea ? "sail" : "fly"}. Speed ${d.speed}: ${d.speedText}`; q(".cp-count").setAttribute("aria-label", `${squares(d.sel)} to fly`);
  const set = (b, why, title, on = false) => { b.disabled = !!why || d.busy; b.title = sea(d, why || title); b.classList.toggle("on", on); if (b.dataset.kind !== "ahead") b.setAttribute("aria-pressed", on); };
  set(q(".cp-fly"), can ? "" : d.turn ? "The turn ended the move" : d.stuck ? "Adrift" : d.speed > d.flown ? "The edge of the map is ahead" : "No squares left", sea(d, `Fly ${squares(d.sel)} ahead`));
  q('[data-cp="less"]').disabled = !can || d.sel <= 1; q('[data-cp="more"]').disabled = !can || d.sel >= d.max;
  set(q('[data-value="-45"]'), d.noTurn, "Turn left, 45 degrees", d.turn === -45); set(q('[data-value="45"]'), d.noTurn, "Turn right, 45 degrees", d.turn === 45); set(q('[data-h="back"]'), d.noBack, "Turn around, 180 degrees", d.turn === 180);
  q(".cp-placard").textContent = sea(d, placard(d)); q('[data-h="undo"]').disabled = !d.canUndo || d.busy; q('[data-h="next"]').disabled = d.busy;
  const arc = q('[data-h="arc"]'); arc.setAttribute("aria-pressed", d.arc); arc.classList.toggle("on", d.arc);
  fold(e);
  if (e.dataset.wired) return; e.dataset.wired = 1;
  const choose = (n) => { const k = e._deck; if (k.max && !k.busy) { n = Math.max(1, Math.min(k.max, n)); if (n !== k.sel) e._pick(n); } };
  // Turn the needle: point at a number, or hold and drag.
  let held = false;
  const at = (ev) => { const r = e.querySelector(".cp-speed").getBoundingClientRect(), a = (Math.atan2(ev.clientX - r.left - r.width / 2, r.top + r.height / 2 - ev.clientY) * 180) / Math.PI, k = e._deck; choose(Math.round(((Math.max(-SWEEP / 2, Math.min(SWEEP / 2, a)) + SWEEP / 2) / SWEEP) * k.speed) - k.flown); };
  e.addEventListener("pointerdown", (ev) => { if (!ev.target.closest(".cp-speed")) return; held = true; ev.target.closest(".cp-speed").setPointerCapture?.(ev.pointerId); at(ev); });
  e.addEventListener("pointermove", (ev) => { if (held) at(ev); });
  for (const n of ["pointerup", "pointercancel"]) e.addEventListener(n, () => { held = false; });
  e.addEventListener("wheel", (ev) => { if (!ev.target.closest(".cp-speed")) return; ev.preventDefault(); choose(e._deck.sel - Math.sign(ev.deltaY)); }, { passive: false });
  e.addEventListener("keydown", (ev) => { if (!ev.target.closest(".cp-speed")) return; const k = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[ev.key]; if (k) { ev.preventDefault(); ev.stopPropagation(); choose(e._deck.sel + k); } });
  e.addEventListener("click", (ev) => { const b = ev.target.closest("[data-cp]")?.dataset.cp; if (b === "less") choose(e._deck.sel - 1); else if (b === "more") choose(e._deck.sel + 1); else if (b === "fold") { folded = !folded; try { localStorage.setItem("wb-cockpit-fold", folded ? "1" : ""); } catch { /* not kept */ } fold(e); } });
}
let folded = false; try { folded = !!localStorage.getItem("wb-cockpit-fold"); } catch { /* open */ }
function fold(e) { e.classList.toggle("folded", folded); const b = e.querySelector(".cp-fold"); b.textContent = folded ? "+" : "–"; b.title = folded ? "Show the instruments" : "Hide the instruments"; b.setAttribute("aria-label", b.title); }
