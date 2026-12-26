import { ID, tpl, path } from "./config.mjs";
/* Mission boards and bounty boards. Each one is a journal entry with its own sheet; everything it holds sits in the flag "board".
   Players only observe the entry, so what they are allowed to do goes through the GM's client. */
const { HandlebarsApplicationMixin, DialogV2, DocumentSheetV2 } = foundry.applications.api;
export const MISSION_TYPES = { task: ["Tasks", "Task", "fa-clipboard-check"], deployment: ["Deployments", "Deployment", "fa-parachute-box"], raid: ["Raids", "Raid", "fa-explosion"], story: ["Story", "Story", "fa-book-open"] };
const STATUS = { open: "Open", active: "Under way", complete: "Complete", failed: "Failed" };
const OVER = ["complete", "failed"];
const board = (j) => j.getFlag(ID, "board") ?? {};
const flag = (p) => `flags.${ID}.board.${p}`;
const list = (o) => Object.entries(o ?? {}).map(([id, v]) => ({ id, ...v }));
const say = (content) => ChatMessage.create({ content: `<div class="wb-card wb-notice">${content}</div>` });
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
const five = (n) => [1, 2, 3, 4, 5].map((i) => i <= n);
/** Players can tell this target apart: the GM said so, or someone identified it in this fight. */
const spotted = (b) => !!(b.known || b.spotted);
const pilotsOf = (user) => game.actors.filter((a) => a.type === "pilot" && a.testUserPermission(user, "OWNER"));

/* ------------------------------------------------ What each side may do */
const PLAYER_OPS = {
  /** Sign a pilot up for a mission, or take them off again. */
  async crew(j, { id, pilot }, user) {
    const m = board(j).missions?.[id], a = game.actors.get(pilot);
    if (!m || m.hidden || OVER.includes(m.status) || !a?.testUserPermission(user, "OWNER")) return;
    if (m.crew?.[pilot]) return j.update({ [flag(`missions.${id}.crew.-=${pilot}`)]: null });
    if (m.slots > 0 && Object.keys(m.crew ?? {}).length >= m.slots) return;
    return j.update({ [flag(`missions.${id}.crew.${pilot}`)]: { n: Date.now() } });
  },
  async map(j, { src, ratio }, user) {
    if (board(j).kind !== "missions" || typeof src !== "string" || !(user.isGM || user.can("FILES_BROWSE"))) return;
    return j.update({ [flag("map")]: { src, ratio: Math.min(4, Math.max(0.4, Number(ratio) || 1.5)) } });
  },
  async identify(j, { id, name }, user) {
    const b = board(j).bounties?.[id];
    if (!b || b.hidden || spotted(b) || b.status === "claimed") return;
    await j.update({ [flag(`bounties.${id}.spotted`)]: true });
    return say(`<h3>Target confirmed</h3><p class="wb-line"><b>${esc(name)}</b> is <b>${esc(b.name)}</b>${b.reward ? `, bounty ${esc(b.reward)}` : ""}. Called by ${esc(user.name)}.</p>`);
  },
  /** One shared order of take-downs: mark, move up or down, unmark. */
  async order(j, { id, step }) {
    const B = board(j), b = B.bounties?.[id]; if (!b || b.hidden || b.status === "claimed") return;
    const o = [...(B.order ?? [])].filter((x) => B.bounties[x] && B.bounties[x].status !== "claimed"), at = o.indexOf(id);
    if (step === 0) at < 0 ? o.push(id) : o.splice(at, 1);
    else if (at >= 0 && o[at + step]) [o[at], o[at + step]] = [o[at + step], o[at]];
    return j.update({ [flag("order")]: o });
  },
  async claim(j, { id, by }, user) {
    const b = board(j).bounties?.[id], a = by ? foundry.utils.fromUuidSync(by) : null;
    if (!b || b.status === "claimed" || !(user.isGM || a?.testUserPermission(user, "OWNER"))) return;
    const pilot = a?.type === "plane" ? a.system.pilotActor : a, who = pilot ? `${pilot.name}${a.type === "plane" ? ` in ${a.token?.name || a.name}` : ""}` : a ? a.token?.name || a.name : "";
    await j.update({ [flag(`bounties.${id}`)]: { status: "claimed", secret: false, spotted: false, by: who }, [flag("order")]: (board(j).order ?? []).filter((x) => x !== id) });
    if (!b.hidden) return say(`<h3>Bounty collected</h3><p class="wb-line"><b>${esc(b.name)}</b> is down${who ? `, taken by ${esc(who)}` : ""}.</p>${b.reward ? `<p class="wb-line">Reward: <b>${esc(b.reward)}</b></p>` : ""}`);
  }
};
/** Do it here if this client may, otherwise ask the GM's client. */
function act(j, op, data = {}) {
  if (j.isOwner) return PLAYER_OPS[op](j, data, game.user);
  if (!game.users.activeGM) return void ui.notifications.warn("A GM must be connected for this.");
  game.socket.emit(`system.${ID}`, { op: "board", journal: j.id, act: op, data, user: game.user.id });
}
let queue = Promise.resolve();
export function boardSocket() {
  game.socket.on(`system.${ID}`, (d, sender) => {
    if (d.op === "boardShow") { if (d.user !== game.user.id) game.journal.get(d.journal)?.sheet.render({ force: true }); return; }
    if (d.op !== "board" || !game.users.activeGM?.isSelf || !Object.hasOwn(PLAYER_OPS, d.act)) return;
    const j = game.journal.get(d.journal), user = game.users.get(sender ?? d.user);
    if (j && user && board(j).kind) queue = queue.then(() => PLAYER_OPS[d.act](j, d.data ?? {}, user)).catch(console.error);
  });
}

/* ------------------------------------------------ Shared sheet */
class BoardSheet extends HandlebarsApplicationMixin(DocumentSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["warbirds", "wb-sheet", "wb-board"], window: { resizable: true }, form: { submitOnChange: true },
    actions: { add: BoardSheet.#add, edit: BoardSheet.#edit, del: BoardSheet.#del, hide: BoardSheet.#hide, status: BoardSheet.#status, show: BoardSheet.#show, announce: BoardSheet.#announce }
  };
  get title() { return this.document.name; }
  get board() { return board(this.document); }
  /* Observers still need the buttons: only the name field belongs to the GM. */
  _toggleDisabled(off) { for (const e of this.element.querySelectorAll("input[name]")) e.disabled = off; }
  async _onRender(c, o) { await super._onRender(c, o); if (!this.isEditable) for (const b of this.element.querySelectorAll("button")) b.disabled = b.hasAttribute("data-off"); }
  async _prepareContext(o) { const c = await super._prepareContext(o); return Object.assign(c, { doc: this.document, name: this.document.name, gm: this.document.isOwner, board: this.board }); }
  entry(id) { return this.board[this.group]?.[id]; }
  idOf(t) { return t.closest("[data-entry]")?.dataset.entry ?? t.dataset.entry; }
  static async #add() { return this.editEntry(null); }
  static async #edit(ev, t) { return this.editEntry(this.idOf(t)); }
  static async #del(ev, t) {
    const id = this.idOf(t), e = this.entry(id); if (!e) return;
    const ok = ev.shiftKey || (await DialogV2.confirm({ window: { title: "Take this down?" }, classes: ["warbirds", "wb-dialog"], content: `<p>Delete <b>${esc(e.title ?? e.name)}</b>? This cannot be undone.</p>`, rejectClose: false }));
    if (ok) return this.document.update({ [flag(`${this.group}.-=${id}`)]: null, ...(this.board.order ? { [flag("order")]: this.board.order.filter((x) => x !== id) } : {}) });
  }
  static #hide(ev, t) { const id = this.idOf(t); return this.document.update({ [flag(`${this.group}.${id}.hidden`)]: !this.entry(id).hidden }); }
  static #status(ev, t) { return this.document.update({ [flag(`${this.group}.${this.idOf(t)}.status`)]: t.dataset.status }); }
  static #show() { game.socket.emit(`system.${ID}`, { op: "boardShow", journal: this.document.id, user: game.user.id }); ui.notifications.info(`${this.document.name} opened for all players.`); }
  static #announce(ev, t) { return this.announce(this.entry(this.idOf(t))); }
  /** The form for a new or existing entry. */
  async askForm(title, template, data) {
    const content = await foundry.applications.handlebars.renderTemplate(tpl(template), data);
    const r = await DialogV2.wait({ window: { title, icon: "fa-solid fa-pen-nib" }, classes: ["warbirds", "wb-dialog"], position: { width: 560 }, content, rejectClose: false,
      buttons: [{ action: "ok", label: "Post", icon: "fa-solid fa-check", default: true, callback: (e, b) => new foundry.applications.ux.FormDataExtended(b.form).object }, { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", callback: () => null }] });
    return r && typeof r === "object" ? r : null;
  }
}

/* ------------------------------------------------ Missions */
export class MissionBoard extends BoardSheet {
  static DEFAULT_OPTIONS = { classes: ["wb-missions"], position: { width: 1060, height: 780 }, actions: { filter: MissionBoard.#filter, pick: MissionBoard.#pick, crew: MissionBoard.#crew, place: MissionBoard.#place, unplace: MissionBoard.#unplace, goal: MissionBoard.#goal, mapPick: MissionBoard.#mapPick, mapOff: MissionBoard.#mapOff, mapFit: MissionBoard.#mapFit } };
  static PARTS = { sheet: { template: tpl("missions"), scrollable: [".wb-mlist", ".wb-order"] } };
  group = "missions"; type = ""; picked = null; placing = false; view = { x: 0, y: 0, z: 1 };
  get canMap() { return this.document.isOwner || game.user.can("FILES_BROWSE"); }
  async _prepareContext(o) {
    const c = await super._prepareContext(o), B = this.board, rank = { active: 0, open: 1, complete: 2, failed: 3 };
    const all = list(B.missions).filter((m) => c.gm || !m.hidden).sort((a, b) => rank[a.status] - rank[b.status] || (b.n ?? 0) - (a.n ?? 0));
    const row = (m) => ({ ...m, typeLabel: MISSION_TYPES[m.type]?.[1] ?? m.type, icon: MISSION_TYPES[m.type]?.[2], pips: five(m.danger), crewCount: Object.keys(m.crew ?? {}).filter((k) => game.actors.get(k)).length, over: OVER.includes(m.status), stamp: m.status === "open" ? "" : STATUS[m.status], num: m.num ?? "" });
    const shown = all.filter((m) => !this.type || m.type === this.type).map(row);
    if (!all.some((m) => m.id === this.picked)) this.picked = shown[0]?.id ?? null;
    const cur = all.find((m) => m.id === this.picked); let order = null;
    if (cur) {
      const mine = pilotsOf(game.user), r = row(cur);
      order = { ...r, crewList: Object.entries(cur.crew ?? {}).sort((a, b) => (a[1].n ?? 0) - (b[1].n ?? 0)).map(([k]) => game.actors.get(k)).filter(Boolean).map((a) => ({ id: a.id, img: a.img, name: a.name, callsign: a.system.callsign, mine: mine.includes(a) })),
        full: cur.slots > 0 && r.crewCount >= cur.slots, canSign: !r.over && mine.some((a) => !cur.crew?.[a.id]), goals: (cur.goals ?? []).map((g, i) => ({ ...g, i })), statuses: Object.entries(STATUS).map(([k, l]) => ({ k, l, on: k === cur.status })) };
    }
    return Object.assign(c, {
      tabs: [{ k: "", l: "All", n: all.length }, ...Object.entries(MISSION_TYPES).map(([k, [l, , icon]]) => ({ k, l, icon, n: all.filter((m) => m.type === k).length }))].map((t) => ({ ...t, on: t.k === this.type })),
      list: shown.map((m) => ({ ...m, on: m.id === this.picked })), order, map: B.map?.src ? B.map : null, canMap: this.canMap, placing: this.placing,
      pins: all.filter((m) => m.pin && (!this.type || m.type === this.type)).map((m) => ({ ...row(m), on: m.id === this.picked }))
    });
  }
  async _onRender(c, o) { await super._onRender(c, o); this.#bindMap(); }
  async editEntry(id) {
    const m = id ? this.entry(id) : { type: this.type || "task", danger: 1, slots: 0 };
    const r = await this.askForm(id ? "Edit mission" : "New mission", "mission-form", { m, goals: (m.goals ?? []).map((g) => g.t).join("\n"), types: Object.fromEntries(Object.entries(MISSION_TYPES).map(([k, v]) => [k, v[1]])) });
    if (!r) return;
    const old = m.goals ?? [], goals = (r.goals ?? "").split("\n").map((t) => t.trim()).filter(Boolean).map((t) => ({ t, done: old.find((g) => g.t === t)?.done ?? false }));
    const key = id ?? foundry.utils.randomID(), num = m.num ?? Math.max(0, ...list(this.board.missions).map((x) => x.num ?? 0)) + 1;
    this.picked = key;
    return this.document.update({ [flag(`missions.${key}`)]: { title: r.title?.trim() || "Untitled mission", type: r.type, danger: Math.min(5, Math.max(1, Number(r.danger) || 1)), client: r.client ?? "", place: r.place ?? "", reward: r.reward ?? "", brief: r.brief ?? "", slots: Math.max(0, Number(r.slots) || 0), hidden: !!r.hidden, goals, num, status: m.status ?? "open", n: m.n ?? Date.now() } });
  }
  announce(m) { return say(`<h3>${esc(MISSION_TYPES[m.type]?.[1])}: ${esc(m.title)}</h3><p class="wb-line">Danger ${m.danger} of 5${m.place ? `, ${esc(m.place)}` : ""}</p>${m.reward ? `<p class="wb-line">Pay: <b>${esc(m.reward)}</b></p>` : ""}${m.brief ? `<p class="wb-line">${esc(m.brief)}</p>` : ""}`); }
  static #filter(ev, t) { this.type = t.dataset.type; return this.render(); }
  static #pick(ev, t) { if (this.moved && t.classList.contains("wb-pin")) return; this.picked = this.idOf(t); return this.render(); }
  static async #crew(ev, t) {
    const id = this.picked, m = this.entry(id); if (t.dataset.pilot) return act(this.document, "crew", { id, pilot: t.dataset.pilot });
    const free = pilotsOf(game.user).filter((a) => !m.crew?.[a.id]); let who = free.find((a) => a.id === game.user.character?.id) ?? (free.length === 1 ? free[0] : null);
    if (!who && free.length) {
      const r = await DialogV2.wait({ window: { title: "Sign up a pilot", icon: "fa-solid fa-signature" }, classes: ["warbirds", "wb-dialog"], position: { width: 360 }, rejectClose: false, content: `<div class="wb-roll"><label class="wb-row"><span>Pilot</span><select name="pilot">${free.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select></label></div>`,
        buttons: [{ action: "ok", label: "Sign up", icon: "fa-solid fa-check", default: true, callback: (e, b) => new foundry.applications.ux.FormDataExtended(b.form).object }, { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", callback: () => null }] });
      who = game.actors.get(r?.pilot);
    }
    if (who) return act(this.document, "crew", { id, pilot: who.id });
  }
  static #goal(ev, t) { if (!this.document.isOwner) return; const goals = foundry.utils.deepClone(this.entry(this.picked).goals), g = goals[Number(t.dataset.i)]; g.done = !g.done; return this.document.update({ [flag(`missions.${this.picked}.goals`)]: goals }); }
  /* the world map */
  static #mapPick() {
    if (!this.canMap) return void ui.notifications.info("The GM has not put up a world map yet.");
    return new foundry.applications.apps.FilePicker.implementation({ type: "image", current: this.board.map?.src ?? "", callback: (src) => this.setMap(src) }).browse();
  }
  async setMap(src) {
    if (!src) return;
    const img = new Image(); img.src = src;
    try { await img.decode(); } catch { return void ui.notifications.warn("That file could not be opened as an image."); }
    this.view = { x: 0, y: 0, z: 1 };
    return act(this.document, "map", { src, ratio: img.naturalWidth / img.naturalHeight });
  }
  static #mapOff() { return act(this.document, "map", { src: "" }); }
  static #mapFit() { this.view = { x: 0, y: 0, z: 1 }; this.#applyView(); }
  static #place() { if (!this.board.map?.src) return void ui.notifications.warn("Put up a world map first: click the dark glass."); this.placing = !this.placing; return this.render(); }
  static #unplace() { return this.document.update({ [flag(`missions.${this.picked}.pin`)]: null }); }
  #applyView() {
    const g = this.element?.querySelector(".wb-glass"), i = g?.querySelector(".wb-mapinner"); if (!i) return;
    const v = this.view, w = g.clientWidth, h = g.clientHeight; v.z = Math.min(6, Math.max(1, v.z)); v.x = Math.min(0, Math.max(w - w * v.z, v.x)); v.y = Math.min(0, Math.max(h - h * v.z, v.y));
    i.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.z})`; i.style.setProperty("--pin", 1 / v.z);
  }
  #bindMap() {
    const g = this.element.querySelector(".wb-glass.on"); if (!g) return;
    this.#applyView(); this.moved = false;
    const at = (ev) => { const r = g.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
    g.addEventListener("wheel", (ev) => { ev.preventDefault(); const [mx, my] = at(ev), v = this.view, z = Math.min(6, Math.max(1, v.z * (ev.deltaY < 0 ? 1.2 : 1 / 1.2))); v.x = mx - ((mx - v.x) * z) / v.z; v.y = my - ((my - v.y) * z) / v.z; v.z = z; this.#applyView(); }, { passive: false });
    let drag = null;
    g.addEventListener("pointerdown", (ev) => { if (ev.button === 0 && !ev.target.closest(".wb-mapctl")) { drag = [ev.clientX - this.view.x, ev.clientY - this.view.y, ev.clientX, ev.clientY]; this.moved = false; } });
    g.addEventListener("pointermove", (ev) => { if (!drag) return; if (!(ev.buttons & 1)) return void (drag = null); if (Math.hypot(ev.clientX - drag[2], ev.clientY - drag[3]) > 4) this.moved = true; if (this.moved) { this.view.x = ev.clientX - drag[0]; this.view.y = ev.clientY - drag[1]; this.#applyView(); } });
    g.addEventListener("pointerup", (ev) => {
      if (!drag) return; drag = null;
      if (this.moved || !this.placing || !this.picked) return;
      const [mx, my] = at(ev), v = this.view; this.placing = false; this.moved = true;
      this.document.update({ [flag(`missions.${this.picked}.pin`)]: { x: Math.round(((mx - v.x) / v.z / g.clientWidth) * 1e4) / 100, y: Math.round(((my - v.y) / v.z / g.clientHeight) * 1e4) / 100 } });
    });
  }
}

/* ------------------------------------------------ Bounties */
/** The open bounty on this token, if there is one. */
function bountyOn(tok, actor, all = bounties()) {
  const uuid = tok?.uuid ?? actor?.token?.uuid ?? "", id = tok?.actorId ?? actor?.token?.actorId ?? actor?.id;
  return all.find((b) => b.token && b.token === uuid) ?? all.find((b) => !b.token && b.actor && b.actor === id) ?? null;
}
/** Every open bounty this user can see, best target first. */
function bounties() {
  const out = [];
  for (const j of game.journal ?? []) {
    const B = board(j); if (B.kind !== "bounties" || !(j.isOwner || j.testUserPermission(game.user, "OBSERVER"))) continue;
    for (const b of list(B.bounties)) if (b.status !== "claimed" && (!b.hidden || j.isOwner)) out.push({ ...b, j, rank: (B.order ?? []).indexOf(b.id) + 1 });
  }
  return out.sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.danger - a.danger);
}
/** Compare the targeted tokens with the open bounties. */
async function identify() {
  const t = [...game.user.targets]; if (!t.length) return void ui.notifications.warn("Target a token first, then identify it.");
  const all = bounties().filter((b) => !b.hidden);
  for (const x of t) {
    const b = bountyOn(x.document, x.actor, all);
    if (!b) { await say(`<h3>Not a target</h3><p class="wb-line"><b>${esc(x.name)}</b> is not on the bounty board. Checked by ${esc(game.user.name)}.</p>`); continue; }
    if (spotted(b)) ui.notifications.info(`${x.name} is already confirmed as ${b.name}.`); else await act(b.j, "identify", { id: b.id, name: x.name });
  }
}
export class BountyBoard extends BoardSheet {
  static DEFAULT_OPTIONS = { classes: ["wb-bounties"], position: { width: 900, height: 740 }, actions: { identify: BountyBoard.#identify, mark: BountyBoard.#mark, up: BountyBoard.#up, down: BountyBoard.#down, claim: BountyBoard.#claim, reopen: BountyBoard.#reopen, openActor: BountyBoard.#openActor } };
  static PARTS = { sheet: { template: tpl("bounties"), scrollable: [".wb-posters"] } };
  group = "bounties";
  async _prepareContext(o) {
    const c = await super._prepareContext(o), B = this.board, order = B.order ?? [], here = new Set((game.combat?.combatants ?? []).map((x) => (x.hidden && !c.gm ? null : bountyOn(x.token, x.actor)?.id)).filter(Boolean));
    const rows = list(B.bounties).filter((b) => c.gm || !b.hidden).map((b) => { const rank = order.indexOf(b.id) + 1, claimed = b.status === "claimed", clear = !b.secret || spotted(b) || c.gm;
      return { ...b, rank, claimed, title: clear ? b.name : "Unknown", alias: clear ? b.alias : "", face: clear ? b.img : "", pips: five(b.danger), open: !claimed, told: spotted(b),  first: rank === 1, last: rank === order.length, here: here.has(b.id) && (spotted(b) || c.gm), linked: c.gm && !!(b.actor || b.token), tilt: ((b.n ?? 0) % 5) - 2 }; });
    rows.sort((a, b) => a.claimed - b.claimed || (a.rank || 99) - (b.rank || 99) || (b.n ?? 0) - (a.n ?? 0));
    return Object.assign(c, { list: rows, canIdentify: rows.some((b) => b.open && !b.told) });
  }
  async _onFirstRender(c, o) {
    await super._onFirstRender(c, o);
    if (!this.document.isOwner) return;
    this.element.addEventListener("dragover", (ev) => ev.preventDefault());
    this.element.addEventListener("drop", async (ev) => {
      ev.preventDefault(); const d = foundry.applications.ux.TextEditor.implementation.getDragEventData(ev);
      if (d?.type !== "Actor") return void ui.notifications.warn("Drop an actor here: an NPC, a plane or a vehicle.");
      const a = await foundry.utils.fromUuid(d.uuid); if (!a) return;
      if (a.pack) return void ui.notifications.warn("Bring it into the world first, so its tokens can be recognised.");
      return this.editEntry(null, this.fromActor(a));
    });
  }
  /** Start a poster from an actor. A token that is one of many copies is wanted by itself. */
  fromActor(a, tok = null) { const own = tok && !tok.actorLink; return { name: tok?.name || a.name, img: a.img, actor: tok?.actorId ?? a.id, token: own ? tok.uuid : "", danger: 1 }; }
  async editEntry(id, preset = null) {
    const tok = !id && !preset ? canvas?.tokens?.controlled?.[0]?.document : null;
    const b = id ? this.entry(id) : preset ?? (tok?.actor ? this.fromActor(tok.actor, tok) : { danger: 1, actor: "", token: "" });
    const link = b.token ? foundry.utils.fromUuidSync(b.token)?.name : game.actors.get(b.actor)?.name;
    const r = await this.askForm(id ? "Edit bounty" : "New bounty", "bounty-form", { b, link: link ? `Linked to ${b.token ? "the token" : "every token of"} ${link}. It is recognised in fights and marked as collected when shot down.` : "Not linked to anyone, so it will not be recognised in fights. To link it, select a token before pressing New bounty, or drop an actor on the board.", choices: Object.fromEntries([["", "Nobody"], ...game.actors.filter((a) => a.type !== "pilot" || !a.hasPlayerOwner).map((a) => [a.id, a.name])]), actor: b.token ? "" : b.actor ?? "", own: !!b.token });
    if (!r) return;
    const actor = b.token ? b.actor : r.actor ?? b.actor ?? "";
    return this.document.update({ [flag(`bounties.${id ?? foundry.utils.randomID()}`)]: { name: r.name?.trim() || "Unnamed", alias: r.alias ?? "", img: r.img || game.actors.get(actor)?.img || path("assets/icons/npc.svg"), crime: r.crime ?? "", reward: r.reward ?? "", seen: r.seen ?? "", clues: r.clues ?? "", danger: Math.min(5, Math.max(1, Number(r.danger) || 1)), known: !!r.known, secret: !!r.secret, spotted: !!b.spotted, hidden: !!r.hidden, actor, token: b.token ?? "", status: b.status ?? "open", by: b.by ?? "", n: b.n ?? Date.now() } });
  }
  announce(b) { return say(`<h3>Wanted: ${esc(b.secret && !spotted(b) ? "unknown" : b.name)}</h3>${b.crime ? `<p class="wb-line">${esc(b.crime)}</p>` : ""}${b.reward ? `<p class="wb-line">Reward: <b>${esc(b.reward)}</b></p>` : ""}${b.clues ? `<p class="wb-line">${esc(b.clues)}</p>` : ""}`); }
  static #identify() { return identify(); }
  static #mark(ev, t) { return act(this.document, "order", { id: this.idOf(t), step: 0 }); }
  static #up(ev, t) { return act(this.document, "order", { id: this.idOf(t), step: -1 }); }
  static #down(ev, t) { return act(this.document, "order", { id: this.idOf(t), step: 1 }); }
  static #claim(ev, t) { return act(this.document, "claim", { id: this.idOf(t) }); }
  static #reopen(ev, t) { return this.document.update({ [flag(`bounties.${this.idOf(t)}`)]: { status: "open", by: "" } }); }
  static #openActor(ev, t) { const b = this.entry(this.idOf(t)); return (b.token ? foundry.utils.fromUuidSync(b.token)?.actor : game.actors.get(b.actor))?.sheet.render({ force: true }); }
}

/* ------------------------------------------------ In a fight */
/** A red tag with the priority number on identified targets. */
function markToken(t) {
  if (t.wbWanted && !t.wbWanted.destroyed) t.wbWanted.destroy({ children: true });
  t.wbWanted = null;
  const b = bountyOn(t.document, t.actor); if (!b || !spotted(b) || typeof PIXI === "undefined") return;
  const s = (canvas.dimensions?.size ?? 100) / 100, c = new PIXI.Container(), g = new PIXI.Graphics(), x = new PIXI.Text(b.rank ? `WANTED ${b.rank}` : "WANTED", { fontFamily: "WB Stencil, Impact, sans-serif", fontSize: 44, fontWeight: "800", fill: b.rank ? 0xfff5df : 0x23241f, letterSpacing: 2 });
  x.scale.set(0.5); x.position.set(8, 4);
  g.lineStyle(2, 0x12130f).beginFill(b.rank ? 0x8a1f1c : 0xe0d2ae).drawRect(0, 0, x.width + 16, x.height + 8).endFill();
  c.addChild(g, x); c.scale.set(s); c.position.set(((t.document.width ?? 1) * (canvas.dimensions?.size ?? 100) - c.width) / 2, 0); c.eventMode = "none"; c.zIndex = 50;
  t.wbWanted = t.addChild(c);
}
function refreshFight() {
  for (const t of canvas?.tokens?.placeables ?? []) markToken(t);
  ui.combat?.render?.();
}
/** The list of wanted targets above the combat tracker, in priority order. */
function trackerWanted(app, html) {
  const el = html instanceof HTMLElement ? html : html[0], c = app.viewed ?? game.combat;
  el.querySelector(".wb-wanted")?.remove(); for (const b of el.querySelectorAll(".wb-wtag")) b.remove();
  if (!c) return;
  const all = bounties(); if (!all.length) return;
  const seen = new Map();
  for (const x of c.combatants) { if ((x.hidden && !game.user.isGM) || x.isDefeated) continue; const b = bountyOn(x.token, x.actor, all); if (b && spotted(b) && !seen.has(b.id)) seen.set(b.id, { b, x }); }
  for (const { b, x } of seen.values()) { const n = el.querySelector(`[data-combatant-id="${x.id}"] .token-name`); if (n) { const s = document.createElement("span"); s.className = `wb-wtag${b.rank ? " on" : ""}`; s.textContent = b.rank ? `Wanted ${b.rank}` : "Wanted"; n.append(s); } }
  const unknown = all.some((b) => !spotted(b) && !b.hidden); if (!seen.size && !unknown) return;
  const box = document.createElement("section"); box.className = "wb-wanted";
  box.innerHTML = `<h4>Wanted in this fight</h4><ol>${[...seen.values()].sort((p, q) => (p.b.rank || 99) - (q.b.rank || 99)).map(({ b, x }) => `<li><button type="button" class="wb-wrank${b.rank ? " on" : ""}" data-w="mark" data-id="${b.id}" title="${b.rank ? "Take off the priority list" : "Make this a priority"}">${b.rank || "+"}</button><button type="button" class="wb-wname" data-w="target" data-c="${x.id}" title="Target this token"><b>${esc(b.name)}</b><small>${esc(b.reward)}</small></button>${b.rank > 1 ? `<button type="button" data-w="up" data-id="${b.id}" title="Higher priority" aria-label="Higher priority"><i class="fa-solid fa-arrow-up"></i></button>` : ""}</li>`).join("")}</ol>${unknown ? `<button type="button" class="wb-wident" data-w="identify" title="Tells everyone whether your targeted token is on the bounty board">Is my target wanted?</button>` : ""}`;
  box.addEventListener("click", (ev) => {
    const t = ev.target.closest("[data-w]"); if (!t) return; ev.preventDefault(); ev.stopPropagation();
    const w = t.dataset.w, b = all.find((x) => x.id === t.dataset.id);
    if (w === "identify") return identify();
    if (w === "target") { const o = c.combatants.get(t.dataset.c)?.token?.object; if (!o) return void ui.notifications.warn("That token is not on the scene you are viewing."); o.setTarget(true, { releaseOthers: true }); return canvas.animatePan({ x: o.center.x, y: o.center.y, duration: 250 }); }
    if (b) return act(b.j, "order", { id: b.id, step: w === "up" ? -1 : 0 });
  });
  (el.querySelector(".combat-tracker-header") ?? el).append(box);
}

/* ------------------------------------------------ Journal tab and hooks */
async function create(kind) {
  const name = kind === "missions" ? "Mission Board" : "Bounty Board";
  const j = await getDocumentClass("JournalEntry").create({ name, ownership: { default: 2 }, flags: { core: { sheetClass: `${ID}.${kind === "missions" ? "MissionBoard" : "BountyBoard"}` }, [ID]: { board: { kind } } } });
  j?.sheet.render({ force: true }); return j;
}
export function registerBoards() {
  const cfg = foundry.applications.apps.DocumentSheetConfig;
  cfg.registerSheet(JournalEntry, ID, MissionBoard, { makeDefault: false, canBeDefault: false, label: "Warbirds Mission Board" });
  cfg.registerSheet(JournalEntry, ID, BountyBoard, { makeDefault: false, canBeDefault: false, label: "Warbirds Bounty Board" });
  Hooks.on("renderJournalDirectory", (app, html) => {
    const el = html instanceof HTMLElement ? html : html[0];
    for (const j of game.journal) { const k = board(j).kind, a = k && el.querySelector(`[data-entry-id="${j.id}"] .entry-name`); if (a && !a.querySelector("i")) { const i = document.createElement("i"); i.className = `fa-solid ${k === "missions" ? "fa-map-location-dot" : "fa-crosshairs"} wb-jicon`; a.prepend(i); } }
    if (!game.user.isGM || app.collection?.metadata || el.querySelector(".wb-create")) return;
    const row = document.createElement("div"); row.className = "wb-create";
    row.innerHTML = `<button type="button" data-make="missions"><i class="fa-solid fa-map-location-dot"></i><span>Mission Board</span></button><button type="button" data-make="bounties"><i class="fa-solid fa-crosshairs"></i><span>Bounty Board</span></button>`;
    row.addEventListener("click", (ev) => { const b = ev.target.closest("[data-make]"); if (b) create(b.dataset.make); });
    const head = el.querySelector(".directory-header"), actions = head?.querySelector(".header-actions, .action-buttons");
    if (actions) actions.after(row); else (head ?? el).prepend(row);
  });
  Hooks.on("renderCombatTracker", trackerWanted);
  Hooks.on("drawToken", markToken);
  const isBounty = (j) => board(j).kind === "bounties";
  for (const h of ["createJournalEntry", "updateJournalEntry", "deleteJournalEntry"]) Hooks.on(h, (j) => { if (isBounty(j)) refreshFight(); });
  // "In this fight" on open boards follows the combat.
  for (const h of ["createCombatant", "deleteCombatant", "deleteCombat"]) Hooks.on(h, () => { for (const j of game.journal) if (isBounty(j) && j.sheet?.rendered) j.sheet.render(); });
  // The next fight starts with nobody confirmed.
  Hooks.on("deleteCombat", async () => {
    if (!game.users.activeGM?.isSelf) return;
    for (const j of game.journal) { const up = isBounty(j) ? list(board(j).bounties).filter((b) => b.spotted).map((b) => [flag(`bounties.${b.id}.spotted`), false]) : []; if (up.length) await j.update(Object.fromEntries(up)); }
  });
  // Crew names and pictures on open mission boards.
  Hooks.on("updateActor", (a) => { if (a.type === "pilot") for (const j of game.journal) if (board(j).kind === "missions" && j.sheet?.rendered && Object.values(board(j).missions ?? {}).some((m) => m.crew?.[a.id])) j.sheet.render(); });
  Hooks.on("warbirds.takedown", (actor, target) => {
    const found = new Set();
    for (const j of game.journal) for (const b of isBounty(j) ? list(board(j).bounties) : []) if (b.status !== "claimed" && !found.has(b.id) && bountyOn(null, target, [b])) { found.add(b.id); act(j, "claim", { id: b.id, by: actor.uuid }); }
  });
  Object.assign(game.warbirds, { createMissionBoard: () => create("missions"), createBountyBoard: () => create("bounties"), identify });
}
