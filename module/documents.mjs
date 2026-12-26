import { ID, path, clamp } from "./config.mjs";
import { newRoundFor, checkReady, onNose, isFlier, isReady, drift, turnOver } from "./flight.mjs";
import { fullAmmo, load, standing, eliteEdge } from "./board.mjs";
import { isPrivate } from "./dice.mjs";
import { destroyed } from "./bail.mjs";
import { mayEnd, judge } from "./ground.mjs";
import { wrecked, turnPassed } from "./wreck.mjs";
import { setSide, sideOf as sheetSide } from "./token.mjs";
import { addLog, logChanges } from "./log.mjs";
const DEFAULT_ACTOR = { pilot: ["icons/pilot.svg", "tokens/pilot.svg"], npc: ["icons/npc.svg", "tokens/npc.svg"], plane: ["planes/warbird.svg", "tokens/warbird.svg"], vehicle: ["icons/airship.svg", "icons/airship.svg"] };
const DEFAULT_ITEM = { armament: "lmg", trait: "t_general", subsystem: "sub_generic", weapon: "pistol", armour: "jacket", gear: "survival", feature: "advantage" };
const asset = (p) => path(`assets/${p}`);
export { asset };

export class WarbirdsActor extends Actor {
  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;
    const [img, tok] = DEFAULT_ACTOR[this.type] ?? [];
    const up = {};
    const noArt = !data.img || data.img === "icons/svg/mystery-man.svg";
    if (noArt && img) { up.img = asset(img); up["prototypeToken.texture.src"] = asset(tok); }
    if (!data.prototypeToken?.bar1) {
      const person = ["pilot", "npc"].includes(this.type);
      Object.assign(up, {
        "prototypeToken.bar1.attribute": person ? "health" : "structure", "prototypeToken.bar2.attribute": this.type === "pilot" ? "reserve" : null,
        "prototypeToken.displayBars": CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER, "prototypeToken.displayName": CONST.TOKEN_DISPLAY_MODES.HOVER,
        "prototypeToken.actorLink": this.type === "pilot", "prototypeToken.sight.enabled": this.type === "pilot" || this.type === "plane"
      });
      if (this.type === "plane") Object.assign(up, { "prototypeToken.width": 2, "prototypeToken.height": 2 });
      if (this.type === "pilot") up["prototypeToken.disposition"] = CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    }
    if (Object.keys(up).length) this.updateSource(up);
  }

  async _preUpdate(changes, options, user) {
    if ((await super._preUpdate(changes, options, user)) === false) return false;
    // A plane with its own pilot is one particular aircraft: new tokens share its damage, ammo and parts.
    if (this.type === "plane" && foundry.utils.getProperty(changes, "system.pilot")) foundry.utils.setProperty(changes, "prototypeToken.actorLink", true);
    logChanges(this, changes, options);
  }

  /* ---------------- hangar: parts belong to the pilot, copies are mounted on planes ---------------- */
  /** Planes this pilot owns. */
  get planes() { return game.actors.filter((a) => a.type === "plane" && a.system.pilot === this.uuid); }
  /** Where one of this pilot's items is mounted: { plane, item } or null. */
  fittedAt(id) {
    for (const plane of game.actors) {
      if (plane.type !== "plane") continue;
      const item = plane.items.find((i) => { const h = i.getFlag(ID, "hangar"); return h && h.pilot === this.uuid && h.item === id; });
      if (item) return { plane, item };
    }
    return null;
  }
  async fitPart(item, plane, options = {}) {
    const at = this.fittedAt(item.id);
    if (at?.plane === plane) return at.item;
    if (!plane?.isOwner || (at && !at.plane.isOwner)) return void ui.notifications.warn(`You do not own ${(plane?.isOwner ? at.plane : plane)?.name ?? "that plane"}.`);
    const sys = plane.system, slots = item.system.slots ?? 0;
    if (slots && sys.hardpointsUsed + slots > sys.hardpointsMax) return void ui.notifications.warn(`${item.name} needs ${slots} hard point(s). ${plane.name} has ${Math.max(0, sys.hardpointsMax - sys.hardpointsUsed)} free.`);
    if (at) await at.plane.removePart(at.item, at.plane === plane ? options : {});
    return plane.addPart(this.items.get(item.id), { pilot: this.uuid, item: item.id }, options);
  }
  async unfitPart(item) {
    const at = this.fittedAt(item.id);
    if (!at) return;
    if (!at.plane.isOwner) return void ui.notifications.warn(`You do not own ${at.plane.name}.`);
    return at.plane.removePart(at.item);
  }
  /** Take a part off a plane and keep it in the hangar. */
  async storePart(plane, item) {
    if (!plane.isOwner) return void ui.notifications.warn(`You do not own ${plane.name}.`);
    if (item.getFlag(ID, "hangar")) return plane.removePart(item);
    const data = item.toObject(); delete data._id;
    const mods = Object.values(data.flags?.[ID]?.ammo ?? {}).reduce((t, n) => t + n, 0);
    if (data.type === "armament") {
      let max = data.system.ammo.max - mods;
      if (!mods && data.system.category === "gun" && plane.items.some((i) => i.type === "trait" && i.system.included && i.system.halfAmmo)) max *= 2;
      data.system.ammo = { max, value: Math.min(max, data.system.ammo.value) };
    }
    if (data.type === "trait") data.system.included = false;
    if (data.flags) delete data.flags[ID];
    const [made] = await this.createEmbeddedDocuments("Item", [data], { wbQuiet: true });
    await plane.removePart(item);
    return made;
  }
  /** Remember what is mounted from the hangar right now. Saving under an old name replaces it. */
  async saveLoadout(plane, name) {
    const parts = plane.items.map((i) => i.getFlag(ID, "hangar")).filter((h) => h?.pilot === this.uuid).map((h) => h.item);
    const list = this.system.toObject().loadouts.filter((l) => !(l.plane === plane.uuid && l.name === name));
    return this.update({ "system.loadouts": [...list, { id: foundry.utils.randomID(), name, plane: plane.uuid, parts }] });
  }
  async applyLoadout(id) {
    const l = this.system.loadouts.find((x) => x.id === id), plane = l && this.planes.find((p) => p.uuid === l.plane);
    if (!plane) return;
    const on = plane.items.filter((i) => i.getFlag(ID, "hangar")?.pilot === this.uuid);
    for (const i of on) if (!l.parts.includes(i.getFlag(ID, "hangar").item)) await plane.removePart(i, { wbQuiet: true });
    // Hard points from traits must exist before the stores that need them.
    const want = l.parts.map((p) => this.items.get(p)).filter(Boolean).sort((a, b) => (a.type === "trait" ? 0 : 1) - (b.type === "trait" ? 0 : 1));
    for (const p of want) await this.fitPart(p, plane, { wbQuiet: true });
    await addLog(plane, `${plane.name} was fitted with the ${l.name} loadout`);
    ui.notifications.info(`${plane.name}: ${l.name} fitted.`);
  }
  /** A part dropped on this plane, from anywhere. A pilot's own part is mounted from the hangar, not copied. */
  receivePart(item) { return item.parent?.type === "pilot" && item.parent.isOwner ? item.parent.fitPart(item, this) : this.addPart(item); }

  /** A player character taking over a plane fills every weapon, extra capacity included. When they leave, what no longer fits goes too. */
  async update(data, options) {
    const plane = this.type === "plane", was = plane ? this.system.pilot : null, state = plane ? this.system.stateKey : "", out = await super.update(data, options);
    if (plane && this.system.pilot !== was) await this.manned();
    if (plane && state !== "gone" && this.system.stateKey === "gone" && !this.pack) { destroyed(this); wrecked(); }
    return out;
  }
  async manned() {
    const pc = standing(this) === "player"; await load(this, !pc);
    // A plane is on the side of the NPC who flies it.
    const p = this.system.pilotActor; if (p && !pc && game.user.isGM && sheetSide(this) !== sheetSide(p)) await setSide(this, sheetSide(p));
    if (pc) ui.notifications.info(`${this.system.pilotActor?.name ?? "The pilot"} takes ${this.name}: every weapon is full.`);
  }

  /** Token bars show what is left; the actor stores damage. */
  async modifyTokenAttribute(attribute, value, isDelta = false, isBar = true) {
    if (!["health", "structure"].includes(attribute)) return super.modifyTokenAttribute(attribute, value, isDelta, isBar);
    const res = this.system[attribute]; if (!res) return this;
    const left = isDelta ? res.max - res.damage + value : value;
    return this.update({ [`system.${attribute}.damage`]: clamp(res.max - left, 0, res.max * 3) });
  }

  get initiativeFormula() {
    const s = this.system;
    if (this.type === "plane") return s.crippled ? "0" : `1d6 + ${s.ratings.dogfighting + s.dogfightBonus} + ${(s.sa / 100).toFixed(2)}`;
    if (this.type === "vehicle" && ["zeppelin", "ship"].includes(s.kind)) return s.stateKey === "ok" ? `1d6 + ${s.helm + s.perf + s.penalty}` : "0";
    if (this.type === "vehicle") return `${s.threatTotal}`;
    if (this.type === "npc" && s.thug) return `${s.initiative}`;
    return `1d6 + ${s.initiative ?? 0}${this.type === "pilot" ? " + 0.1" : ""}`;
  }

  /** Add a plane part, keeping hard points and ammunition straight. Returns the new item. */
  async addPart(item, hangar = null, options = {}) {
    const data = item.toObject(); delete data._id; delete data._key;
    data.flags = { ...data.flags, [ID]: hangar ? { hangar } : {} };
    if (data.type === "trait") data.system.included = false;
    const sys = this.system, slots = data.system.slots ?? 0;
    if (!hangar && slots && sys.hardpointsUsed + slots > sys.hardpointsMax) ui.notifications.warn(`${this.name} has ${sys.hardpointsMax} hard point(s) and is now overloaded.`);
    const [made] = await this.createEmbeddedDocuments("Item", [data], options);
    if (made?.type === "trait") await this.#ammoTrait(made);
    // A gun fitted after Additional Guns or Extra Capacity gets the same change.
    if (made?.type === "armament" && made.system.category === "gun") for (const t of this.items.filter((i) => i.type === "trait" && (i.system.halfAmmo || (i.name.startsWith("Extra Capacity") && !i.system.included)))) await this.#ammoTrait(t, [this.items.get(made.id)]);
    // A full weapon on a player character's plane starts with the extra rounds too.
    const now = made && this.items.get(made.id);
    if (now?.type === "armament" && now.system.ammo.max && now.system.ammo.value >= now.system.ammo.max && fullAmmo(now) > now.system.ammo.value) await now.update({ "system.ammo.value": fullAmmo(now) });
    if (made) ui.notifications.info(`${made.name} fitted to ${this.name}.`);
    return made;
  }
  async #ammoTrait(trait, only = null) {
    const extra = trait.name.startsWith("Extra Capacity"), half = trait.system.halfAmmo;
    if (!extra && !half) return;
    const guns = only ?? this.items.filter((i) => i.type === "armament" && i.system.category === "gun");
    const second = this.items.filter((i) => i.name.startsWith("Extra Capacity")).findIndex((i) => i.id === trait.id) > 0;
    await this.updateEmbeddedDocuments("Item", guns.map((g) => {
      const max = g.system.ammo.max, base = max >= 20 ? 6 : max >= 10 && g.system.damage < 3 ? 4 : 2;
      const d = extra ? (second ? base / 2 : base) : -Math.floor(max / 2);
      return { _id: g.id, "system.ammo.max": max + d, "system.ammo.value": Math.max(0, Math.min(max + d, g.system.ammo.value + (d > 0 ? d : 0))), [`flags.${ID}.ammo.${trait.id}`]: d };
    }));
  }
  /** Undo ammunition changes when a trait is removed. */
  async removePart(item, options = {}) {
    if (this.type === "pilot" && this.fittedAt(item.id)) await this.unfitPart(item);
    const home = item.getFlag(ID, "hangar");
    if (home) {
      // Back to the hangar: remember how much ammunition is left.
      const own = foundry.utils.fromUuidSync(home.pilot)?.items?.get(home.item), k = item.type === "trait" ? "uses" : "ammo";
      if (own?.isOwner && own.system[k]?.max) await own.update({ [`system.${k}.value`]: Math.min(own.system[k].max, item.system[k].value) });
    }
    const ups = this.items.filter((g) => g.getFlag(ID, `ammo.${item.id}`)).map((g) => {
      const d = g.getFlag(ID, `ammo.${item.id}`), max = Math.max(0, g.system.ammo.max - d);
      return { _id: g.id, "system.ammo.max": max, "system.ammo.value": Math.min(max, g.system.ammo.value + Math.max(0, -d)), [`flags.${ID}.ammo.-=${item.id}`]: null };
    });
    if (ups.length) await this.updateEmbeddedDocuments("Item", ups);
    return item.delete(options);
  }
  /** Refuel and rearm: every armament and use counter back to full. */
  async rearm() {
    const ups = this.items.filter((i) => (i.system.ammo?.max ?? 0) > 0).map((i) => ({ _id: i.id, "system.ammo.value": fullAmmo(i) }));
    ups.push(...this.items.filter((i) => (i.system.uses?.max ?? 0) > 0).map((i) => ({ _id: i.id, "system.uses.value": i.system.uses.max })));
    if (ups.length) await this.updateEmbeddedDocuments("Item", ups);
    await addLog(this, `${this.name} was refuelled and rearmed`);
    ui.notifications.info(`${this.name} is refuelled and rearmed.`);
  }
}

export class WarbirdsItem extends Item {
  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;
    if (!data.img || data.img === "icons/svg/item-bag.svg") this.updateSource({ img: asset(`icons/${DEFAULT_ITEM[this.type] ?? "t_general"}.svg`) });
  }
}

/** Bonus for having more aircraft in the fight: +1 each, to +2. */
export function airAdvantage(combatant) {
  const side = (c) => Math.sign(c.token?.disposition ?? 0), mine = side(combatant);
  const planes = combatant.combat.combatants.filter((c) => c.actor?.type === "plane" && !c.isDefeated && !c.actor.system.crippled);
  const ours = planes.filter((c) => side(c) === mine).length, theirs = planes.filter((c) => side(c) === -mine).length;
  return mine && theirs ? clamp(ours - theirs, 0, 2) : 0;
}

export class WarbirdsCombatant extends Combatant {
  _getInitiativeFormula() {
    const a = this.actor; if (!a) return "1d6";
    let f = a.initiativeFormula;
    if (a.type === "plane" && !a.system.crippled) {
      const adv = airAdvantage(this);
      if (adv) f += ` + ${adv}`;
      const nose = onNose(this); if (nose) f += ` + ${nose}`;
      const elite = eliteEdge(a); if (elite) f += ` + ${elite}`;
    }
    return f;
  }
}

export class WarbirdsCombat extends Combat {
  get groundRounds() { return this.getFlag(ID, "ground") ?? null; }
  /** A stunt bonus is spent by the Dogfighting roll it was earned for. */
  async rollInitiative(ids, options) {
    if (isPrivate()) options = { ...options, messageOptions: { ...options?.messageOptions, rollMode: "gmroll" } };
    const out = await super.rollInitiative(ids, options);
    for (const id of typeof ids === "string" ? [ids] : ids) {
      const a = this.combatants.get(id)?.actor;
      if (a?.type === "plane" && a.system.dogfightBonus && a.isOwner) await a.update({ "system.dogfightBonus": 0 });
    }
    return out;
  }
  async startCombat() {
    const out = await super.startCombat(), alt = game.settings.get(ID, "startAltitude");
    if (alt && game.user.isGM && this.groundRounds === null && this.combatants.some((c) => c.actor?.type === "plane")) await this.setFlag(ID, "ground", alt);
    return out;
  }
  /** A plane that has not moved flies on before its turn ends. */
  async nextTurn() {
    if (this._wbEnding) return this; this._wbEnding = true;
    const flown = isReady(this);
    try { if (flown && !(await mayEnd(this, this.combatant))) return this; await drift(this); await turnOver(this); if (flown) await judge(this, this.combatant); const out = await super.nextTurn(); if (flown) turnPassed(this); return out; } finally { this._wbEnding = false; }
  }
  async nextRound() {
    if (game.user.isGM) { await drift(this, true); await turnOver(this); }
    const flown = isReady(this) && !this._wbEnding; if (flown) await judge(this, this.combatant);
    const out = await super.nextRound();
    if (game.user.isGM) await this.newRound();
    if (flown) turnPassed(this);
    return out;
  }
  /** Planes roll again, and each one drops one step toward the ground. Runs on one GM's client. */
  async newRound() {
    const planes = this.combatants.some(isFlier), reroll = game.settings.get(ID, "rerollDogfight");
    if (planes) await newRoundFor(this, reroll);
    await this.update({ ...(planes && reroll ? { turn: null } : {}), [`flags.${ID}.opened`]: this.round });
    await checkReady(this);
  }
}

/* ---------------- Foundry's Toggle Combat State button starts and ends the fight ---------------- */
const sideOf = (c) => Math.sign(c.token?.disposition ?? 0);
/** Friendly and hostile both still in it. */
const opposed = (list) => list.some((c) => sideOf(c) > 0) && list.some((c) => sideOf(c) < 0);
const fighting = (c) => !c.isDefeated && !["out", "gone"].includes(c.actor?.system?.stateKey) && !(["zeppelin", "ship"].includes(c.actor?.system?.kind) && c.actor.system.stateKey === "down");
export class WarbirdsTokenDocument extends TokenDocument {
  /** Ships are laid under zeppelins, and zeppelins under the planes, so theirs can still be clicked. Its turn star would be bigger than the ship, so the map draws a small one instead. */
  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;
    const k = this.actor?.system?.kind; if (k === "zeppelin" || k === "ship") this.updateSource({ sort: k === "ship" ? -20 : -10, turnMarker: { mode: 0 } });
  }
  static async createCombatants(tokens, options = {}) {
    const made = await super.createCombatants(tokens, options);
    const combat = options.combat ?? made?.[0]?.parent ?? game.combat;
    if (made?.length && combat && !combat.started && game.user.isGM && game.settings.get(ID, "toggleCombat")) {
      await combat.startCombat();
      const air = combat.combatants.some((c) => c.actor?.type === "plane");
      await ChatMessage.create({ content: `<div class="wb-card wb-notice"><h3>Combat begins</h3><p class="wb-line">${air ? "Every pilot rolls Dogfighting." : "Everyone rolls initiative."}</p></div>` });
    }
    return made;
  }
  static async deleteCombatants(tokens, options = {}) {
    const combat = options.combat ?? game.combat;
    if (!combat?.started || !game.user.isGM || !game.settings.get(ID, "toggleCombat")) return super.deleteCombatants(tokens, options);
    const ids = new Set(tokens.map((t) => t.id)), all = [...combat.combatants], out = all.filter((c) => ids.has(c.tokenId)), stay = all.filter((c) => !out.includes(c));
    if (!out.length) return super.deleteCombatants(tokens, options);
    let end = !stay.length || (opposed(all) && !opposed(stay.filter(fighting)));
    if (!end && opposed(all)) {
      const names = foundry.utils.escapeHTML(out.map((c) => c.name).join(", ")), leave = out.length > 1 ? "Only these leave" : "Only this one leaves";
      const answer = await foundry.applications.api.DialogV2.wait({ window: { title: "Stop the combat?", icon: "fa-solid fa-khanda" }, classes: ["warbirds", "wb-dialog"], position: { width: 420 }, rejectClose: false,
        content: `<p>Both sides are still fighting. End the combat for everyone, or take only <b>${names}</b> out of it?</p>`,
        buttons: [{ action: "end", label: "End combat", icon: "fa-solid fa-flag-checkered", default: true, callback: () => "end" }, { action: "leave", label: leave, icon: "fa-solid fa-person-walking-arrow-right", callback: () => "leave" }, { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", callback: () => null }] });
      if (answer !== "end" && answer !== "leave") return [];
      end = answer === "end";
    }
    if (end) { await combat.delete(); canvas?.tokens?.hud?.rendered && canvas.tokens.hud.render(); return out; }
    // Whoever leaves early still survived it: the flight log hears about them when the fight ends.
    const left = out.filter((c) => c.actor && fighting(c)).map((c) => c.actor.uuid);
    if (left.length) await combat.setFlag(ID, "left", [...new Set([...(combat.getFlag(ID, "left") ?? []), ...left])]);
    return super.deleteCombatants(tokens, options);
  }
}
