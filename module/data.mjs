import { SKILLS, FLIGHT, MODS, parseTrack, growTrack } from "./config.mjs";
import { STANDINGS, toughness } from "./board.mjs";
const f = foundry.data.fields;
const int = (initial = 0, o = {}) => new f.NumberField({ required: true, nullable: false, integer: true, initial, ...o });
const str = (initial = "", o = {}) => new f.StringField({ required: true, blank: true, initial, ...o });
const bool = (initial = false) => new f.BooleanField({ initial });
const html = () => new f.HTMLField({ required: true, blank: true });
const choice = (initial, choices) => new f.StringField({ required: true, blank: false, initial, choices });
/** Damage is stored; value/max are derived so tokens can show a bar. */
const track = (base) => new f.SchemaField({ damage: int(0, { min: 0 }), value: int(base), max: int(base) });
const skill = (level = 0) => new f.SchemaField({ level: int(level, { min: 0, max: 6 }), xp: int(0, { min: 0 }), knack: bool(), stat: str(), note: str() });

/** Shared: work out penalty and state from a damage track. */
/** "extra" boxes at the front are a bonus: they are not doubled when it comes to being shot down for good. */
function applyTrack(sys, res, penalties, states, extra = 0) {
  const max = Math.max(1, penalties.length);
  res.max = max; res.extra = extra;
  const dmg = res.damage;
  res.value = Math.max(-max, max - dmg);
  sys.track = penalties.map((p, i) => ({ penalty: p, filled: i < dmg, n: i + 1, bonus: i < extra }));
  sys.penalty = dmg <= 0 ? 0 : penalties[Math.min(dmg, max) - 1];
  sys.stateKey = dmg >= (max - extra) * 2 + extra ? "gone" : dmg > max ? "out" : dmg === max ? "down" : "ok";
  sys.state = states[sys.stateKey];
}
const PERSON = { ok: "Up and Fighting", down: "Down but Not Out", out: "Out of the Fight", gone: "Out of the Fight" };

/* ---------------------------------------------------------------- Pilot */
export class PilotData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      stats: new f.SchemaField({ body: int(0, { min: -3, max: 3 }), mind: int(0, { min: -3, max: 3 }), spirit: int(1, { min: -3, max: 3 }) }),
      health: track(3),
      reserve: new f.SchemaField({ value: int(4, { min: 0 }), max: int(4) }),
      fame: int(2, { min: 0, max: 6 }), rank: int(1, { min: 0, max: 6 }), fp: int(0, { min: 0 }),
      statPoints: int(0, { min: 0 }), xp: int(0, { min: 0 }),
      lifeOnLine: bool(), scandal: bool(),
      standing: choice("auto", Object.keys(STANDINGS)), callsign: str(), squadron: str(), nationality: str(), occupation: str(),
      kills: new f.SchemaField({ air: int(0, { min: 0 }), surface: int(0, { min: 0 }) }),
      bonus: new f.SchemaField({ defence: int(), resist: int(), health: int() }),
      skills: new f.SchemaField(Object.fromEntries(Object.keys(SKILLS).map((k) => [k, skill()]))),
      flight: new f.SchemaField(Object.fromEntries(Object.keys(FLIGHT).map((k) => [k, skill(k === "electronicWarfare" ? 0 : 1)]))),
      loadouts: new f.ArrayField(new f.SchemaField({ id: str(), name: str(), plane: str(), parts: new f.ArrayField(str()) })),
      appearance: html(), biography: html(), notes: html()
    };
  }
  get isPerson() { return true; }
  statOf(key) {
    if (key in this.flight) return this.sa;
    const s = this.skills[key]; const opts = SKILLS[key][1];
    return this.stats[opts.includes(s.stat) ? s.stat : opts[0]];
  }
  prepareDerivedData() {
    const { body, mind, spirit } = this.stats;
    this.sa = body + mind + spirit;
    const levels = [...Object.values(this.skills), ...Object.values(this.flight)].map((s) => s.level);
    this.reserve.max = Math.max(0, ...levels) + 2;
    const worn = this.parent.items.filter((i) => i.type === "armour" && i.system.equipped);
    const sum = (k) => worn.reduce((t, i) => t + i.system[k], 0);
    applyTrack(this, this.health, parseTrack("", Math.max(1, 3 + body + spirit + this.bonus.health)), PERSON);
    if (this.stateKey === "gone" && this.lifeOnLine) this.state = "Dead";
    this.life = this.lifeOnLine ? 1 : 0;
    this.physical = Math.min(0, ...worn.map((i) => i.system.penalty));
    this.defence = 3 + body + this.skills.athletics.level + sum("defence") + this.bonus.defence + this.penalty + this.life;
    this.resist = spirit + sum("resist") + this.bonus.resist;
    this.resistBullet = spirit + sum("bulletResist") + this.bonus.resist;
    this.initiative = mind + this.skills.awareness.level + this.penalty + this.life;
    this.fpNeeded = 3 * (this.fame + 1);
    const { air, surface } = this.kills;
    this.ace = Math.max(air, surface) >= 50 ? "Elite Ace" : air >= 10 && surface >= 10 ? "Double Ace" : air >= 10 ? "Dogfighting Ace" : surface >= 10 ? "Strafing Ace" : "";
  }
  getRollData() { return { ...this, ...this.stats }; }
}

/* ---------------------------------------------------------------- NPC */
export class NpcData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      stats: new f.SchemaField({ body: int(0), mind: int(0), spirit: int(0) }),
      health: track(3), healthMax: int(3, { min: 1 }), thug: bool(),
      reserve: new f.SchemaField({ value: int(0, { min: 0 }), max: int(0) }),
      baseDefence: int(4), baseResist: int(0), baseBullet: int(0), initiativeBonus: int(1), attackBonus: int(0), skillBonus: int(0),
      lifeOnLine: bool(), combatant: bool(true), skillText: str(), notes: html()
    };
  }
  get isPerson() { return true; }
  prepareDerivedData() {
    applyTrack(this, this.health, this.thug ? [0] : parseTrack("", this.healthMax), PERSON);
    if (this.thug && this.health.damage > 0) { this.stateKey = "out"; this.state = "Out of the Fight"; }
    this.sa = this.stats.body + this.stats.mind + this.stats.spirit;
    this.life = this.lifeOnLine ? 1 : 0;
    this.defence = this.baseDefence + this.penalty + this.life;
    this.resist = this.baseResist; this.resistBullet = this.baseBullet || this.baseResist;
    this.initiative = this.initiativeBonus + this.penalty + this.life;
  }
}

/* ---------------------------------------------------------------- Plane */
export class PlaneData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      expansion: choice("core", ["core", "wwii", "jet"]), group: str(), source: str(),
      planeClass: choice("fighter", ["fighter", "courier"]), modelName: str(),
      performance: int(3, { min: 0 }), armour: int(3, { min: 0 }),
      structure: track(5), structureBase: int(5, { min: 1 }), trackText: str("0 0 -1 -1 -2"),
      threat: int(0, { min: 0 }), hardpoints: int(1, { min: 0 }), loadNotes: str(),
      hasRadar: bool(), radar: int(0), epm: int(0, { min: 0 }), super: int(0, { min: 0 }),
      art: new f.SchemaField({ on: bool(), src: str(), nose: int(180), base: str(), baseNose: int(180) }),
      nose: new f.NumberField({ required: true, nullable: false, integer: true, initial: 180, choices: [0, 90, 180, 270] }), ceiling: str(), endurance: str(), cargo: str(), radio: str("100 km"),
      pilot: str(), stance: choice("break", ["break", "escape", "shoot", "stunt", "drag", "ambush"]),
      hold: int(0, { min: 0, max: 2 }), dogfightBonus: int(0), strafingRun: bool(), unaware: bool(),
      crew: new f.SchemaField({
        name: str(), standing: choice("auto", Object.keys(STANDINGS)), sa: int(0), piloting: int(2), strafing: int(1), gunnery: int(2), ordinance: int(1), electronicWarfare: int(0), reserve: int(0, { min: 0 })
      }),
      special: str(), notes: html()
    };
  }
  /** The linked pilot, if it is a world actor this client can see. */
  get pilotActor() {
    if (!this.pilot) return null;
    try { const a = foundry.utils.fromUuidSync(this.pilot); return a?.type === "pilot" && a !== this.parent ? a : null; } catch { return null; }
  }
  prepareDerivedData() {
    const parts = this.parent.items.contents;
    const traits = parts.filter((i) => i.type === "trait");
    const m = Object.fromEntries(Object.keys(MODS).map((k) => [k, 0]));
    for (const t of traits) for (const k in MODS) {
      if (MODS[k][1] && t.system.included) continue;
      m[k] += t.system.mods[k] ?? 0;
    }
    this.mods = m;
    const pilot = this.pilotActor?.system;
    const lv = (k) => (pilot ? pilot.flight[k].level : this.crew[k]);
    this.sa = pilot ? pilot.sa ?? 0 : this.crew.sa;
    this.skillLevels = Object.fromEntries(Object.keys(FLIGHT).map((k) => [k, lv(k)]));
    this.perf = Math.max(0, this.performance + m.performance);
    this.armourTotal = Math.max(0, this.armour + m.armour);
    const base = parseTrack(this.trackText, this.structureBase);
    const extra = toughness(this.parent);
    applyTrack(this, this.structure, [...Array(extra).fill(0), ...growTrack(base, m.structure, m.dr)], { ok: "Fit to Fly", down: "Trailing Smoke", out: "Crippled", gone: "Going Down" }, extra);
    if (this.stateKey === "out" || this.stateKey === "gone") this.penalty = -3;
    this.crippled = this.stateKey === "out" || this.stateKey === "gone";
    this.life = pilot?.lifeOnLine ? 1 : 0;
    const pen = this.penalty + this.life + (pilot?.penalty ?? 0);
    this.totalPenalty = pen;
    const s = this.skillLevels;
    const fly = this.perf + s.piloting + this.sa + pen;
    this.ratings = {
      dogfighting: fly + m.dogfighting,
      disengage: fly + m.disengage + this.super,
      strafing: this.perf + s.strafing + this.sa + pen + m.strafing,
      gunnery: s.gunnery + this.sa + pen + m.gunnery,
      ordinance: s.ordinance + this.sa + pen + m.ordinance,
      piloting: s.piloting + this.sa + pen,
      ew: s.electronicWarfare + this.sa + this.radar + pen,
      awareness: (pilot ? pilot.skills.awareness.level : 0) + this.sa + m.awareness + pen
    };
    this.defences = {
      break: fly + m.break,
      escape: fly + 2 + m.escape,
      shoot: fly - 2 + m.shoot + (this.strafingRun ? m.shootStrafe : 0),
      stunt: s.piloting + this.sa + pen + m.stunt,
      drag: fly + 4 + m.escape,
      ambush: this.perf
    };
    this.threatTotal = this.planeClass === "courier" ? Math.max(0, this.threat + m.threat) : 0;
    this.canStunt = this.perf >= 3 && this.stateKey === "ok" && this.planeClass === "fighter";
    const arms = parts.filter((i) => i.type === "armament");
    this.hardpointsMax = this.hardpoints + m.hardpoints;
    this.hardpointsUsed = parts.reduce((t, i) => t + (i.type === "armament" || i.type === "trait" ? i.system.slots ?? 0 : 0), 0);
    this.gunEffect = traits.find((t) => t.system.ammoEffect && t.system.category === "gunnery")?.system.ammoEffect ?? "";
    this.armaments = arms.length;
  }
}

/* ---------------------------------------------------------------- Vehicle */
export class VehicleData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      expansion: choice("core", ["core", "wwii", "jet"]), kind: choice("airship", ["airship", "zeppelin", "ship", "train", "tank", "fort"]),
      armour: int(4, { min: 0 }), performance: int(1, { min: 0 }), helm: int(3, { min: 0 }), beam: int(24, { min: 5, max: 100 }), baseDefence: int(4),
      structure: track(8), structureBase: int(8, { min: 1 }), trackText: str(), threat: int(0, { min: 0 }), special: str(), notes: html()
    };
  }
  prepareDerivedData() {
    applyTrack(this, this.structure, parseTrack(this.trackText, this.structureBase), this.kind === "ship" ? { ok: "Afloat", down: "Sinking", out: "Sinking", gone: "Sunk" } : { ok: "Operational", down: "Adrift", out: "Adrift", gone: "Destroyed" });
    const subs = this.parent.items.filter((i) => i.type === "subsystem");
    const lost = subs.reduce((t, s) => t + Math.floor(s.system.destroyed / Math.max(1, s.system.lossPer)), 0);
    this.threatTotal = this.stateKey === "ok" ? Math.max(0, this.threat - lost) : 0;
    this.defence = this.stateKey === "ok" ? this.baseDefence + this.penalty : ["airship", "zeppelin"].includes(this.kind) ? 1 : this.baseDefence + this.penalty;
    this.armourTotal = this.armour; this.perf = this.performance;
    const engines = subs.filter((s) => /engine/i.test(s.name));
    this.adrift = this.stateKey !== "ok" || (engines.length > 0 && engines.every((s) => s.system.destroyed >= s.system.count));
  }
}

/* ---------------------------------------------------------------- Items */
const common = () => ({ expansion: choice("core", ["core", "wwii", "jet"]), source: str(), description: html() });
const ammo = (n = 0) => new f.SchemaField({ value: int(n, { min: 0 }), max: int(n, { min: 0 }) });

export class ArmamentData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...common(), category: choice("gun", ["gun", "turret", "ordinance", "missile"]),
      accuracy: int(0), damage: int(1), ap: int(0, { min: 0 }), ammo: ammo(10), range: int(0, { min: 0 }), attacks: int(1, { min: 1, max: 4 }),
      slots: int(0, { min: 0 }), bvr: bool(), er: bool(), headToHead: bool(true), antiPersonnel: bool(), slowOnly: bool(), ignoresEpm: bool(),
      ammoEffect: str(), special: str()
    };
  }
}
export class TraitData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...common(), category: choice("general", ["gunnery", "ordinance", "dogfighting", "strafing", "general", "courier"]),
      restriction: str(), effect: str(), included: bool(), slots: int(0, { min: 0 }), value: int(4, { min: 0 }),
      ammoEffect: str(), halfAmmo: bool(), uses: ammo(0),
      mods: new f.SchemaField(Object.fromEntries(Object.keys(MODS).map((k) => [k, int(0)])))
    };
  }
}
export class SubsystemData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...common(), defence: int(6), armour: int(4), structure: new f.SchemaField({ damage: int(0, { min: 0 }), max: int(3, { min: 1 }) }), trackText: str(),
      count: int(1, { min: 1 }), destroyed: int(0, { min: 0 }), lossPer: int(1, { min: 1 }), hitMin: int(1), hitMax: int(1),
      hasAttack: bool(), attack: int(2), damage: int(2), ap: int(0), every: int(1, { min: 1 }), range: int(0, { min: 0 }), special: str()
    };
  }
  prepareDerivedData() {
    const t = parseTrack(this.trackText, this.structure.max);
    this.penalty = this.structure.damage > 0 ? t[Math.min(this.structure.damage, t.length) - 1] : 0;
    this.disabled = this.destroyed >= this.count;
    this.boxes = Array.from({ length: this.structure.max }, (_, i) => ({ n: i + 1, filled: this.disabled || i < this.structure.damage }));
  }
}
export class WeaponData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...common(), skill: choice("shooting", ["shooting", "closeCombat"]), accuracy: int(0), damage: int(1), range: str(), ammo: ammo(0),
      value: int(1, { min: 0 }), bullet: bool(), auto: bool(), equipped: bool(true), special: str()
    };
  }
}
export class ArmourData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { ...common(), resist: int(1), bulletResist: int(0), defence: int(0), penalty: int(0, { max: 0 }), value: int(1, { min: 0 }), equipped: bool(true), special: str() };
  }
}
export class GearData extends foundry.abstract.TypeDataModel {
  static defineSchema() { return { ...common(), value: int(1, { min: 0 }), quantity: int(1, { min: 0 }), uses: ammo(0), effect: str() }; }
}
export class FeatureData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { ...common(), kind: choice("advantage", ["advantage", "disadvantage"]), severity: choice("minor", ["minor", "major"]), used: bool(), effect: str() };
  }
}
