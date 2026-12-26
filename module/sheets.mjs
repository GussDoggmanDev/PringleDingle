import { ID, tpl, SKILLS, FLIGHT, STATS, MODS, ARMAMENT, TRAIT_CATS, EXPANSIONS, DEFENCES, PLANE_CLASSES, VEHICLES, WEAPON_SKILLS, OCCUPATIONS, FAME_RANKS, SKILL_RANKS, signed } from "./config.mjs";
import { STANDINGS, fullAmmo } from "./board.mjs";
import { SIDES, sideOf, setSide, setArt, chooseArt } from "./token.mjs";
import { enemyPilots, isTemplate, seat } from "./crew.mjs";
import * as dice from "./dice.mjs";
import { readLog, removeLog, addLog } from "./log.mjs";
const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const { ActorSheetV2, ItemSheetV2 } = foundry.applications.sheets;
const enrich = (h, doc) => foundry.applications.ux.TextEditor.implementation.enrichHTML(h ?? "", { relativeTo: doc, secrets: doc.isOwner });
const labels = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
const rowId = (t) => t.closest("[data-item-id]")?.dataset.itemId;

class BaseActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["warbirds", "wb-sheet"], position: { width: 760, height: 720 }, window: { resizable: true }, form: { submitOnChange: true },
    actions: {
      portrait: BaseActorSheet.#portrait, itemEdit: BaseActorSheet.#itemEdit, itemDelete: BaseActorSheet.#itemDelete, itemCreate: BaseActorSheet.#itemCreate,
      itemToggle: BaseActorSheet.#itemToggle, attack: BaseActorSheet.#attack, box: BaseActorSheet.#box, step: BaseActorSheet.#step, itemChat: BaseActorSheet.#itemChat,
      lifeLine: BaseActorSheet.#lifeLine, repair: BaseActorSheet.#repair, logDelete: BaseActorSheet.#logDelete
    }
  };
  tabGroups = { main: "gear" };
  get title() { return this.document.name; }
  async _prepareContext(options) {
    const ctx = await super._prepareContext(options), a = this.document, sys = a.system;
    const items = a.items.contents.slice().sort((x, y) => (x.sort || 0) - (y.sort || 0) || x.name.localeCompare(y.name));
    return Object.assign(ctx, {
      actor: a, system: sys, source: a._source, fields: a.system.schema.fields, items, tabs: this.tabGroups, isOwner: a.isOwner, editable: this.isEditable, isGM: game.user.isGM,
      sides: game.user.isGM && !a.pack && ["pilot", "npc", "plane"].includes(a.type) ? SIDES.map(([v, l]) => ({ v, l, on: v === sideOf(a) })) : null,
      log: ["pilot", "plane"].includes(a.type) ? readLog(a).map((e) => ({ ...e, when: new Date(e.n).toLocaleString() })) : null,
      expansions: EXPANSIONS, notesHTML: await enrich(sys.notes, a), by: (t) => items.filter((i) => i.type === t)
    });
  }
  /** The log opens at its newest line, and follows new ones. */
  changeTab(tab, group, options) { super.changeTab(tab, group, options); if (tab === "log") this.#toLogEnd(); }
  #logSize = 0;
  #toLogEnd() { const s = this.element?.querySelector(".wb-telegram")?.closest(".wb-scroll"); if (s) s.scrollTop = s.scrollHeight; }
  async _onRender(context, options) {
    await super._onRender(context, options);
    const n = context.log?.length ?? 0;
    if (this.tabGroups.main === "log" && n > this.#logSize) this.#toLogEnd();
    this.#logSize = n;
    this.element?.querySelector("[data-side]")?.addEventListener("change", async (ev) => { ev.stopPropagation(); await setSide(this.document, ev.target.value); });
  }
  static #logDelete(ev, t) { return removeLog(this.document, t.closest("[data-log]").dataset.log); }
  /* actions: `this` is the sheet */
  static #portrait() {
    if (!this.isEditable) return;
    return new foundry.applications.apps.FilePicker.implementation({ type: "image", current: this.document.img, callback: (p) => this.document.update({ img: p }) }).browse();
  }
  static #itemEdit(ev, t) { this.document.items.get(rowId(t))?.sheet.render({ force: true }); }
  static async #itemDelete(ev, t) {
    const i = this.document.items.get(rowId(t)); if (!i) return;
    const ok = ev.shiftKey || (await DialogV2.confirm({ window: { title: `Remove ${i.name}?` }, classes: ["warbirds", "wb-dialog"], content: `<p>Remove this from ${foundry.utils.escapeHTML?.(this.document.name) ?? "the sheet"}?</p>`, rejectClose: false }));
    if (ok) return this.document.removePart(i);
  }
  static async #itemCreate(ev, t) {
    const { type, name, ...rest } = t.dataset;
    const system = {}; for (const k of ["kind", "category", "skill"]) if (rest[k]) system[k] = rest[k];
    const [i] = await this.document.createEmbeddedDocuments("Item", [{ type, name: name ?? "New", system, flags: { [ID]: { fresh: true } } }]);
    i?.sheet.render({ force: true });
  }
  static #itemToggle(ev, t) { const i = this.document.items.get(rowId(t)), k = t.dataset.key; return i?.update({ [`system.${k}`]: !foundry.utils.getProperty(i.system, k) }); }
  static #attack(ev, t) { const i = this.document.items.get(rowId(t)); if (i) return dice.rollAttack(this.document, i, { fast: ev.shiftKey }); }
  static async #itemChat(ev, t) {
    const i = this.document.items.get(rowId(t)); if (!i) return;
    const s = i.system, content = await foundry.applications.handlebars.renderTemplate(tpl("item-card"), { i, text: s.effect || s.special || "", html: await enrich(s.description, i) });
    return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.document }), content });
  }
  /** Click a box on a Health or Structure track. */
  static #box(ev, t) {
    if (!this.isEditable) return;
    const n = Number(t.dataset.n), id = rowId(t);
    if (id) { const i = this.document.items.get(id), d = i.system.structure.damage; return i.update({ "system.structure.damage": n === d ? n - 1 : n, ...(n < i.system.structure.max && i.system.disabled ? { "system.destroyed": Math.max(0, i.system.destroyed - 1) } : {}) }); }
    const k = t.dataset.track, d = this.document.system[k].damage;
    return this.document.update({ [`system.${k}.damage`]: n === d ? n - 1 : n });
  }
  static #step(ev, t) {
    const d = Number(t.dataset.delta), id = rowId(t), doc = id ? this.document.items.get(id) : t.dataset.pilot ? dice.reserveOf(this.document)?.actor : this.document;
    if (!doc) return;
    const p = t.dataset.pilot ? dice.reserveOf(this.document).path : t.dataset.path, v = foundry.utils.getProperty(doc, p), max = t.dataset.max ? Number(t.dataset.max) : Infinity;
    return doc.update({ [p]: Math.min(max, Math.max(0, v + d)) });
  }
  static #lifeLine() { return this.document.update({ "system.lifeOnLine": !this.document.system.lifeOnLine }); }
  static #repair() {
    const k = this.document.system.health ? "health" : "structure", ups = this.document.items.filter((i) => i.type === "subsystem").map((i) => ({ _id: i.id, "system.structure.damage": 0, "system.destroyed": 0 }));
    return this.document.update({ [`system.${k}.damage`]: 0 }, { wbRepair: true }).then(() => ups.length && this.document.updateEmbeddedDocuments("Item", ups));
  }
  static ACCEPTS = [];
  async _onDropItem(ev, item) {
    if (!this.document.isOwner) return null;
    const bay = ev.target?.closest?.("[data-bay]");
    if (this.document.type === "pilot") {
      const from = item.parent;
      if (from === this.document && bay) return this.document.fitPart(item, game.actors.get(bay.dataset.bay));
      if (from?.type === "plane" && !from.pack && from.system.pilot === this.document.uuid) return this.document.storePart(from, item);
    }
    if (item.parent === this.document) return this._onSortItem?.(ev, item) ?? null;
    if (!this.constructor.ACCEPTS.includes(item.type)) {
      ui.notifications.warn(this.document.type === "plane" ? `${item.name} is not a plane part.` : `${item.name} does not go on this sheet.${["armament", "trait"].includes(item.type) ? " Drop it on a plane." : ""}`);
      return null;
    }
    if (this.document.type === "plane") return this.document.receivePart(item);
    const data = item.toObject(); delete data._id;
    const same = item.type === "gear" ? this.document.items.find((i) => i.type === "gear" && i.name === item.name) : null;
    if (same) { const r = await same.update({ "system.quantity": same.system.quantity + 1 }); await addLog(this.document, `${this.document.name} acquired another ${same.name}`); return r; }
    const [made] = await this.document.createEmbeddedDocuments("Item", [data]);
    if (made && this.document.type === "pilot") {
      if (["armament", "trait"].includes(made.type)) { this.tabGroups.main = "hangar"; this.render(); }
      if (bay) return this.document.fitPart(made, game.actors.get(bay.dataset.bay));
    }
    return made;
  }
}

export class PilotSheet extends BaseActorSheet {
  static DEFAULT_OPTIONS = { classes: ["wb-pilot"], position: { width: 780, height: 780 }, actions: { skill: PilotSheet.#skill, stat: PilotSheet.#stat, raise: PilotSheet.#raise, refill: PilotSheet.#refill, toggle: PilotSheet.#toggle, openPlane: PilotSheet.#openPlane, pickPlane: PilotSheet.#pickPlane, fit: PilotSheet.#fit, unfit: PilotSheet.#unfit, store: PilotSheet.#store, loadoutSave: PilotSheet.#loadoutSave, loadoutApply: PilotSheet.#loadoutApply, loadoutDelete: PilotSheet.#loadoutDelete } };
  static PARTS = { sheet: { template: tpl("pilot"), scrollable: [".wb-scroll", ".wb-skills"] } };
  static ACCEPTS = ["weapon", "armour", "gear", "feature", "armament", "trait"];
  hangarPlane = null;
  async _prepareContext(o) {
    const c = await super._prepareContext(o), s = c.system;
    const list = (defs, group) => Object.entries(defs).map(([k, [label, stats, icon]]) => {
      const d = s[group][k], stat = group === "flight" ? "sa" : stats.includes(d.stat) ? d.stat : stats[0], sv = group === "flight" ? s.sa : s.stats[stat];
      return { key: k, group, label, icon, ...d, stat, stats, multi: stats.length > 1, statLabel: group === "flight" ? "SA" : stat[0].toUpperCase() + stat.slice(1), total: sv + d.level + s.penalty + s.life + (stat === "body" ? s.physical : 0), rank: SKILL_RANKS[d.level], cost: 2 * (d.level + 1), ready: d.level < 6 && d.xp >= 2 * (d.level + 1) };
    });
    const planes = this.document.planes, hangar = this.#hangar(c, planes);
    return Object.assign(c, {
      skills: list(SKILLS, "skills").filter((k) => k.key !== "madScience" || dice.setting("optionalRules") || k.level), flight: list(FLIGHT, "flight"), statList: Object.entries(STATS).map(([k, label]) => ({ k, label, v: s.stats[k] })),
      standings: game.user.isGM ? STANDINGS : null, weapons: c.by("weapon"), armours: c.by("armour"), gear: c.by("gear"), advantages: c.by("feature").filter((i) => i.system.kind === "advantage"), disadvantages: c.by("feature").filter((i) => i.system.kind === "disadvantage"),
      useRank: dice.setting("useRank"), fameRank: FAME_RANKS[s.fame], occupations: labels(OCCUPATIONS), planes, hangar, bioHTML: await enrich(s.biography, this.document), appHTML: await enrich(s.appearance, this.document)
    });
  }
  /** The On Hangar tab: what the pilot owns, and what is on the selected plane. */
  #hangar(c, planes) {
    const plane = planes.find((p) => p.id === this.hangarPlane) ?? planes[0] ?? null; this.hangarPlane = plane?.id ?? null;
    const row = (i) => {
      const at = this.document.fittedAt(i.id), src = at?.item ?? i, y = i.system, a = i.type === "trait" ? src.system.uses : src.system.ammo;
      const info = i.type === "armament" ? `${y.slots ? `${y.slots} hard point${y.slots > 1 ? "s" : ""} · ` : ""}Acc ${signed(y.accuracy)} · Lead ${signed(y.damage)}${y.ap ? ` · AP ${y.ap}` : ""}${y.bvr ? " · BVR" : ""}`
        : i.type === "weapon" ? `Lead ${signed(y.damage)}${y.range ? ` · ${y.range}` : ""}` : i.type === "armour" ? `Resist ${signed(y.resist)}` : y.effect;
      return { id: i.id, img: i.img, name: i.name, info, ammo: a?.max ? `${a.value}/${i.type === "armament" ? fullAmmo(src) : a.max}` : "", at: at?.plane.name ?? "", here: !!plane && at?.plane === plane, qty: i.type === "gear" && y.quantity > 1 ? y.quantity : "" };
    };
    const armCat = (k) => c.by("armament").filter((i) => k.includes(i.system.category)).map(row);
    const groups = [["Guns", armCat(["gun", "turret"])], ["Bombs, rockets and missiles", armCat(["ordinance", "missile"])], ["Aircraft traits", c.by("trait").map(row)],
      ["Gear to stow aboard", [...c.by("weapon"), ...c.by("armour"), ...c.by("gear")].map(row)]].map(([label, list]) => ({ label, list })).filter((g) => g.list.length);
    let bay = null;
    if (plane) {
      const cell = (i) => ({ id: i.id, img: i.img, name: i.name, span: Math.max(1, i.system.slots ?? 0), mine: !!i.getFlag(ID, "hangar"), fixed: i.type === "trait" && i.system.included });
      const p = plane.system, by = (f) => plane.items.filter(f).map(cell), free = Math.max(0, p.hardpointsMax - p.hardpointsUsed);
      const fitted = plane.items.map((i) => i.getFlag(ID, "hangar")).filter((h) => h?.pilot === this.document.uuid).map((h) => h.item).sort().join();
      bay = { id: plane.id, name: plane.name, img: plane.img, used: p.hardpointsUsed, max: p.hardpointsMax, guns: by((i) => i.type === "armament" && !i.system.slots), stores: by((i) => ["armament", "trait"].includes(i.type) && i.system.slots > 0), empty: Array.from({ length: free }, () => 1),
        traits: by((i) => i.type === "trait" && !i.system.slots), stowed: by((i) => ["weapon", "armour", "gear"].includes(i.type)),
        loadouts: this.document.system.loadouts.filter((l) => l.plane === plane.uuid).map((l) => ({ id: l.id, name: l.name, on: [...l.parts].filter((x) => this.document.items.has(x)).sort().join() === fitted })) };
    }
    return { planes: planes.map((p) => ({ id: p.id, name: p.name, img: p.img, on: p === plane })), bay, groups };
  }
  get #plane() { return game.actors.get(this.hangarPlane); }
  static #pickPlane(ev, t) { this.hangarPlane = t.dataset.id; return this.render(); }
  static #fit(ev, t) { const i = this.document.items.get(rowId(t)); return this.#plane ? this.document.fitPart(i, this.#plane) : void ui.notifications.warn("This pilot has no plane yet. Drag one onto the sheet first."); }
  static #unfit(ev, t) { return this.document.unfitPart(this.document.items.get(rowId(t))); }
  /** Click a mounted part in the bay: it goes back to the hangar. */
  static #store(ev, t) { const i = this.#plane?.items.get(t.dataset.id); if (i && !(i.type === "trait" && i.system.included)) return this.document.storePart(this.#plane, i); }
  static async #loadoutSave() {
    const r = await DialogV2.wait({ window: { title: "Save loadout", icon: "fa-solid fa-floppy-disk" }, classes: ["warbirds", "wb-dialog"], position: { width: 380 }, rejectClose: false,
      content: `<div class="wb-roll"><label class="wb-row"><span>Name</span><input type="text" name="name" placeholder="Ground attack" autofocus></label><p class="wb-note">Saves the hangar parts now on this plane. An existing name is replaced.</p></div>`,
      buttons: [{ action: "ok", label: "Save", icon: "fa-solid fa-check", default: true, callback: (e, b) => new foundry.applications.ux.FormDataExtended(b.form).object }, { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", callback: () => null }] });
    if (r && typeof r === "object" && this.#plane) return this.document.saveLoadout(this.#plane, r.name?.trim() || "Loadout");
  }
  static #loadoutApply(ev, t) { return this.document.applyLoadout(t.dataset.id); }
  static #loadoutDelete(ev, t) { return this.document.update({ "system.loadouts": this.document.system.toObject().loadouts.filter((l) => l.id !== t.dataset.id) }); }
  static #skill(ev, t) { return dice.rollSkill(this.document, t.dataset.key, { fast: ev.shiftKey }); }
  static #stat(ev, t) { return dice.rollStat(this.document, t.dataset.key, { fast: ev.shiftKey }); }
  static #raise(ev, t) {
    const { key, group } = t.dataset, d = this.document.system[group][key], cost = 2 * (d.level + 1);
    if (d.level >= 6 || d.xp < cost) return void ui.notifications.warn(`Level ${d.level + 1} costs ${cost} XP.`);
    return this.document.update({ [`system.${group}.${key}`]: { level: d.level + 1, xp: d.xp - cost } });
  }
  static #refill() { return this.document.update({ "system.reserve.value": this.document.system.reserve.max }); }
  static #toggle(ev, t) { return this.document.update({ [t.dataset.path]: !foundry.utils.getProperty(this.document, t.dataset.path) }); }
  static #openPlane(ev, t) { game.actors.get(t.dataset.id)?.sheet.render({ force: true }); }
  async _onDropActor(ev, actor) {
    if (actor.type !== "plane") return null;
    let plane = actor;
    if (actor.pack) { if (!game.user.can("ACTOR_CREATE")) return void ui.notifications.warn("You need permission to create actors to take a plane from a compendium."); plane = await getDocumentClass("Actor").create(game.actors.fromCompendium(actor)); }
    if (!plane.isOwner) return void ui.notifications.warn(`You do not own ${plane.name}.`);
    await plane.update({ "system.pilot": this.document.uuid }); ui.notifications.info(`${this.document.name} now flies ${plane.name}.`); this.render(); return plane;
  }
}

export class PlaneSheet extends BaseActorSheet {
  static DEFAULT_OPTIONS = { classes: ["wb-plane"], position: { width: 860, height: 800 }, actions: { plane: PlaneSheet.#roll, stance: PlaneSheet.#stance, holdFire: PlaneSheet.#hold, rearm: PlaneSheet.#rearm, unlink: PlaneSheet.#unlink, openPilot: PlaneSheet.#openPilot, merge: PlaneSheet.#merge, strafeMode: PlaneSheet.#strafe, parts: PlaneSheet.#parts, artToggle: PlaneSheet.#artToggle, artPick: PlaneSheet.#artPick } };
  static PARTS = { sheet: { template: tpl("plane"), scrollable: [".wb-scroll"] } };
  static ACCEPTS = ["armament", "trait", "weapon", "armour", "gear"];
  static SET = ["Improved Turbo-Supercharger", "Reduced Turn Radius", "G-Reduction"];
  tabGroups = { main: "arms" };
  _onRender(context, options) {
    super._onRender?.(context, options);
    this.element.querySelector("[data-enemy-pilot]")?.addEventListener("change", async (ev) => { ev.stopPropagation(); const d = (await enemyPilots()).find((x) => x.id === ev.target.value); if (d) seat([this.document], d); });
  }
  async _prepareContext(o) {
    const c = await super._prepareContext(o), s = c.system, p = s.pilotActor;
    const cat = (k) => c.by("armament").filter((i) => k.includes(i.system.category));
    const r = s.ratings, die = (n) => `1d6${signed(n)}`;
    return Object.assign(c, {
      stowed: c.items.filter((i) => ["weapon", "armour", "gear"].includes(i.type)),
      standings: game.user.isGM ? STANDINGS : null,
      enemyPilots: game.user.isGM && !p ? (await enemyPilots()).map((d) => ({ id: d.id, name: d.name })) : null,
      pilot: p, reserve: dice.reserveOf(this.document), guns: cat(["gun", "turret"]), stores: cat(["ordinance", "missile"]),
      traitGroups: Object.entries(TRAIT_CATS).map(([k, label]) => ({ k, label, list: c.by("trait").filter((i) => i.system.category === k) })).filter((g) => g.list.length),
      canMerge: PlaneSheet.SET.every((n) => c.items.some((i) => i.type === "trait" && i.name === n)),
      defs: ["break", "escape", "shoot", "stunt"].map((k) => ({ k, label: DEFENCES[k].split(" (")[0], v: k === "stunt" ? die(s.defences.stunt) : s.defences[k], on: s.stance === k, off: k === "stunt" && !s.canStunt })),
      main: [["dogfighting", "Dogfighting", "fa-plane-up"], ["strafing", "Strafing", "fa-plane-arrival"], ["disengage", "Disengage", "fa-cloud"], ...(s.hasRadar || s.expansion === "jet" ? [["ew", "Electronic Warfare", "fa-satellite-dish"]] : [])].map(([k, label, icon]) => ({ k, label, icon, v: die(r[k] + (k === "dogfighting" ? s.dogfightBonus : 0)) })),
      utility: [["pullup", "Pull up", 9], ["landing", "Land", 6], ["ambush", "Ambush", ""], ["spot", "Spot ambush", ""], ["fuel", "Low fuel", 6], ["bail", "Bail out", 5]].map(([k, label, d]) => ({ k, label, d })),
      gunR: signed(r.gunnery), ordR: signed(r.ordinance), over: s.hardpointsUsed > s.hardpointsMax, classes: PLANE_CLASSES, facings: { 180: "Down", 0: "Up", 90: "Right", 270: "Left" }, jet: s.expansion === "jet" || s.hasRadar || s.epm || s.super,
      crewSkills: Object.entries(FLIGHT).map(([k, [label]]) => ({ k, label, v: s.skillLevels[k] })), expLabel: EXPANSIONS[s.expansion]
    });
  }
  static #roll(ev, t) { return dice.rollPlane(this.document, t.dataset.key, { fast: ev.shiftKey }); }
  static #stance(ev, t) { return this.document.update({ "system.stance": t.dataset.key }); }
  static #hold() { return this.document.update({ "system.hold": (this.document.system.hold + 1) % 3 }); }
  static #strafe() { return this.document.update({ "system.strafingRun": !this.document.system.strafingRun }); }
  static #artToggle() { if (!this.isEditable) return; const a = this.document.system.art; return a.on ? setArt(this.document, false) : a.src ? setArt(this.document, true) : chooseArt(this.document); }
  static #artPick() { if (this.isEditable) return chooseArt(this.document); }
  static #rearm() { return this.document.rearm(); }
  static #unlink() { return this.document.update({ "system.pilot": "" }); }
  static #openPilot() { this.document.system.pilotActor?.sheet.render({ force: true }); }
  static #parts() { for (const e of ["core", "wwii", "jet"]) if (e === this.document.system.expansion || e === "core") game.packs.get(`${ID}.parts-${e}`)?.render({ force: true }); }
  /** All three first Dogfighting traits together become +1 Performance. */
  static async #merge() {
    const ids = PlaneSheet.SET.map((n) => this.document.items.find((i) => i.type === "trait" && i.name === n)?.id).filter(Boolean);
    if (ids.length < 3) return;
    await this.document.deleteEmbeddedDocuments("Item", ids, { wbQuiet: true });
    return this.document.update({ "system.performance": this.document.system.performance + 1 });
  }
  async _onDropActor(ev, actor) {
    if (actor.type !== "pilot") return null;
    if (!this.document.isOwner) return null;
    if (isTemplate(actor)) { await seat([this.document], actor); return actor; }
    if (actor.pack) return void ui.notifications.warn("Import the pilot into the world first.");
    await this.document.update({ "system.pilot": actor.uuid }); return actor;
  }
}

export class NpcSheet extends BaseActorSheet {
  static DEFAULT_OPTIONS = { classes: ["wb-npc"], position: { width: 560, height: 620 }, actions: { npcRoll: NpcSheet.#roll, stat: NpcSheet.#stat } };
  static PARTS = { sheet: { template: tpl("npc"), scrollable: [".wb-scroll"] } };
  static ACCEPTS = ["weapon", "armour", "gear", "feature"];
  async _prepareContext(o) { const c = await super._prepareContext(o); return Object.assign(c, { statList: Object.entries(STATS).map(([k, label]) => ({ k, label, v: c.system.stats[k] })), weapons: c.by("weapon"), others: c.items.filter((i) => i.type !== "weapon") }); }
  static #roll(ev) { return dice.rollNpc(this.document, { fast: ev.shiftKey }); }
  static #stat(ev, t) { return dice.rollStat(this.document, t.dataset.key, { fast: ev.shiftKey }); }
}

export class VehicleSheet extends BaseActorSheet {
  static DEFAULT_OPTIONS = { classes: ["wb-vehicle"], position: { width: 720, height: 720 }, actions: { hitLocation: VehicleSheet.#hit } };
  static PARTS = { sheet: { template: tpl("vehicle"), scrollable: [".wb-scroll"] } };
  static ACCEPTS = ["subsystem"];
  async _prepareContext(o) { const c = await super._prepareContext(o); return Object.assign(c, { subs: c.by("subsystem").sort((a, b) => a.system.hitMin - b.system.hitMin), kinds: VEHICLES, helmed: ["zeppelin", "ship"].includes(c.system.kind) }); }
  static async #hit() { const r = await dice.randomSection(this.document); return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.document }), rolls: [r.roll], sound: CONFIG.sounds.dice, content: `<div class="wb-card"><h3>Hit location</h3><p class="wb-line">Rolled ${r.roll.total}: <b>${r.name}</b></p></div>` }, dice.isPrivate() ? { rollMode: "gmroll" } : {}); }
}

export class WarbirdsItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS = { classes: ["warbirds", "wb-sheet", "wb-item"], position: { width: 520, height: "auto" }, window: { resizable: true }, form: { submitOnChange: true }, actions: { portrait: WarbirdsItemSheet.#portrait } };
  static PARTS = { sheet: { template: tpl("item"), scrollable: [".wb-scroll"] } };
  get title() { return this.document.name; }
  async _prepareContext(o) {
    const c = await super._prepareContext(o), i = this.document, s = i.system;
    return Object.assign(c, {
      item: i, system: s, source: i._source, fields: s.schema.fields, editable: this.isEditable, is: { [i.type]: true }, expansions: EXPANSIONS, armament: ARMAMENT, cats: TRAIT_CATS, weaponSkills: WEAPON_SKILLS,
      kinds: { advantage: "Advantage", disadvantage: "Disadvantage" }, severities: { minor: "Minor", major: "Major" }, effects: { "": "None", incendiary: "Incendiary", piercing: "Armour-piercing" },
      typeLabel: game.i18n.localize(CONFIG.Item.typeLabels[i.type]), descHTML: await enrich(s.description, i), onPlane: i.parent?.type === "plane",
      mods: i.type === "trait" ? Object.entries(MODS).map(([k, [label, structural]]) => ({ k, label, structural, v: s.mods[k] })) : []
    });
  }
  static #portrait() {
    if (!this.isEditable) return;
    return new foundry.applications.apps.FilePicker.implementation({ type: "image", current: this.document.img, callback: (p) => this.document.update({ img: p }) }).browse();
  }
}
