import { ID, tpl, SKILLS, FLIGHT, STATS, OCCUPATIONS, signed } from "./config.mjs";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const LOW = -2, HIGH = 2, NO_KNACK = ["awareness"];
const rule = (k) => game.settings.get(ID, k);

/** Create Pilot: occupation, stats, skills and flight skills by the book, with the points counted as you go. */
export class PilotCreator extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "warbirds-pilot-creator", classes: ["warbirds", "wb-sheet", "wb-creator"], position: { width: 900, height: 760 }, window: { title: "Create Pilot", icon: "fa-solid fa-user-astronaut", resizable: true },
    actions: { bump: PilotCreator.#bump, knack: PilotCreator.#knack, reset: PilotCreator.#reset, make: PilotCreator.#make, page: PilotCreator.#page, trait: PilotCreator.#trait }
  };
  static PARTS = { sheet: { template: tpl("creator"), scrollable: [".wb-cskills", ".wb-ctraits"] } };
  who = { name: "", callsign: "", occupation: "" };
  stats = { body: 0, mind: 0, spirit: 0 }; bought = {}; flight = {}; knack = ""; page = "skills"; traits = {}; list = null;

  /** Everything the rules say about the current choices. */
  sums() {
    const free = OCCUPATIONS[this.who.occupation]?.[1] ?? {}, cap = rule("creationCap"), total = (o) => Object.values(o).reduce((a, n) => a + n, 0);
    const statLeft = 1 - total(this.stats), pool = rule("creationSkill") + 2 * Math.max(0, statLeft);
    const level = (k) => (free[k] ?? 0) + (this.bought[k] ?? 0), fly = (k) => (k === "electronicWarfare" ? 0 : 1) + (this.flight[k] ?? 0);
    return { free, cap, statLeft, pool, skillLeft: pool - total(this.bought), flightLeft: rule("creationFlight") - total(this.flight), level, fly };
  }
  /** Advantages by family, each with its Minor and Major form. */
  async #families() {
    if (this.list) return this.list;
    const fam = {};
    for (const i of await game.packs.get(`${ID}.advantages`)?.getDocuments() ?? []) {
      const s = i.system, name = i.name.replace(/ \((Minor|Major)\)$/, ""), f = (fam[`${s.kind}|${name}`] ??= { key: `${s.kind}|${name}`, name, kind: s.kind, forms: {} });
      f.forms[s.severity] = { doc: i, effect: (s.effect ?? "").replace(/\s*\(Minor: .*\)$/, "") };
    }
    return (this.list = Object.values(fam).sort((a, b) => a.name.localeCompare(b.name)));
  }
  /** One Major against one Major or two Minors, either way round, plus up to three pairs of Minors. */
  balance() {
    const n = { advantage: { minor: 0, major: 0 }, disadvantage: { minor: 0, major: 0 } };
    for (const [k, sev] of Object.entries(this.traits)) n[k.split("|")[0]][sev]++;
    const { advantage: a, disadvantage: d } = n, good = a.minor + 2 * a.major, bad = d.minor + 2 * d.major, room = 3 + (d.major && !a.major ? 2 : 0);
    let stop = "";
    if (a.major > 1 || d.major > 1) stop = `Only one Major ${a.major > 1 ? "Advantage" : "Disadvantage"} is allowed.`;
    else if (a.minor > room) stop = `Too many Minor Advantages: ${room} at most.`;
    else if (good > bad) stop = `Take ${good - bad} more ${good - bad === 1 ? "Minor Disadvantage" : "points of Disadvantages (Minor 1, Major 2)"} to balance your Advantages.`;
    return { good, bad, stop, spare: bad - good };
  }
  get fame() { return this.traits["disadvantage|Forgettable"] ? 1 : this.traits["advantage|Already Famous"] ? 3 : 2; }
  async _prepareContext(o) {
    const c = await super._prepareContext(o), s = this.sums(), { body, mind, spirit } = this.stats, sa = body + mind + spirit;
    const word = (n, one, many) => `${n} ${Math.abs(n) === 1 ? one : many}`;
    const skills = Object.entries(SKILLS).filter(([k]) => k !== "madScience" || rule("optionalRules")).map(([k, [label, stats, icon]]) => {
      const level = s.level(k), best = Math.max(...stats.map((x) => this.stats[x]));
      return { k, label, icon, level, free: s.free[k] ?? 0, total: signed(level + best), from: stats.map((x) => STATS[x]).join(" or "), up: level < s.cap && s.skillLeft > 0, down: (this.bought[k] ?? 0) > 0, knack: this.knack === k, canKnack: level > 0 && !NO_KNACK.includes(k) };
    });
    const top = Math.max(...skills.map((x) => x.level), ...Object.keys(FLIGHT).map(s.fly));
    const todo = [s.statLeft > 0 && `${word(s.statLeft, "Stat Point", "Stat Points")} (now giving ${2 * s.statLeft} skill points)`, s.skillLeft > 0 && word(s.skillLeft, "skill point", "skill points"), s.flightLeft > 0 && word(s.flightLeft, "flight skill point", "flight skill points"), !this.knack && "a Knack"].filter(Boolean);
    const bal = this.balance(), fams = await this.#families();
    const group = (kind, label) => ({ label, list: fams.filter((f) => f.kind === kind).map((f) => ({ name: f.name, key: f.key, on: !!this.traits[f.key], forms: ["minor", "major"].filter((x) => f.forms[x]).map((x) => ({ sev: x, label: x === "minor" ? "Minor" : "Major", effect: f.forms[x].effect, on: this.traits[f.key] === x })) })) });
    if (!bal.stop && bal.spare > 0) todo.push(`${word(bal.spare, "point", "points")} of Advantages, if you want ${bal.spare === 1 ? "it" : "them"}`);
    const stop = s.skillLeft < 0 ? "Too many skill points spent. Lower a skill or a stat." : bal.stop;
    return Object.assign(c, {
      groups: [group("advantage", "Advantages"), group("disadvantage", "Disadvantages")], bal, stop, onSkills: this.page === "skills", chosen: Object.keys(this.traits).length,
      who: this.who, occupations: Object.entries(OCCUPATIONS).map(([k, [l, x]]) => ({ k, l: `${l}: ${Object.entries(x).map(([a, n]) => `${SKILLS[a][0]} ${n}`).join(", ")}`, on: k === this.who.occupation })),
      stats: Object.entries(STATS).map(([k, label]) => ({ k, label, v: signed(this.stats[k]), up: this.stats[k] < HIGH && s.statLeft > 0, down: this.stats[k] > LOW })),
      flight: Object.entries(FLIGHT).map(([k, [label, , icon]]) => ({ k, label, icon, level: s.fly(k), total: signed(s.fly(k) + sa), up: s.fly(k) < s.cap && s.flightLeft > 0, down: (this.flight[k] ?? 0) > 0, jet: k === "electronicWarfare" })),
      skills, s, bonus: 2 * Math.max(0, s.statLeft), over: s.skillLeft < 0, todo: todo.join(", "),
      result: [["SA", signed(sa)], ["Defence", 3 + body + s.level("athletics")], ["Resist", spirit + 1], ["Health", Math.max(1, 3 + body + spirit)], ["Reserve", top + 2], ["Fame", this.fame]].map(([l, v]) => ({ l, v }))
    });
  }
  async _onRender(c, o) {
    await super._onRender(c, o);
    for (const e of this.element.querySelectorAll("[data-who]")) e.addEventListener(e.tagName === "SELECT" ? "change" : "input", () => {
      this.who[e.dataset.who] = e.value; if (e.dataset.who !== "occupation") return;
      // Free levels count toward the cap: points above it come back.
      const s = this.sums(); for (const k of Object.keys(this.bought)) this.bought[k] = Math.max(0, Math.min(this.bought[k], s.cap - (s.free[k] ?? 0)));
      this.#check(); this.render();
    });
  }
  #check() { if (this.knack && !this.sums().level(this.knack)) this.knack = ""; }
  static #bump(ev, t) {
    const { group, k } = t.dataset, d = Number(t.dataset.d), s = this.sums();
    if (group === "stats") { if (d > 0 ? this.stats[k] >= HIGH || s.statLeft < 1 : this.stats[k] <= LOW) return; this.stats[k] += d; }
    else {
      const o = group === "flight" ? this.flight : this.bought, level = group === "flight" ? s.fly(k) : s.level(k), left = group === "flight" ? s.flightLeft : s.skillLeft;
      if (d > 0 ? level >= s.cap || left < 1 : !(o[k] > 0)) return; o[k] = (o[k] ?? 0) + d;
    }
    this.#check(); return this.render();
  }
  static #knack(ev, t) { this.knack = this.knack === t.dataset.k ? "" : t.dataset.k; return this.render(); }
  static #reset() { this.stats = { body: 0, mind: 0, spirit: 0 }; this.bought = {}; this.flight = {}; this.knack = ""; this.traits = {}; return this.render(); }
  static #page(ev, t) { this.page = t.dataset.page; return this.render(); }
  static #trait(ev, t) { const { key, sev } = t.dataset; if (this.traits[key] === sev) delete this.traits[key]; else this.traits[key] = sev; return this.render(); }
  static async #make() {
    const s = this.sums(); if (s.skillLeft < 0 || this.balance().stop || this.busy) return; this.busy = true;
    try {
      const skills = Object.fromEntries(Object.keys(SKILLS).filter((k) => s.level(k) || this.knack === k).map((k) => [k, { level: s.level(k), knack: this.knack === k }]));
      const a = await getDocumentClass("Actor").create({ name: this.who.name.trim() || "New Pilot", type: "pilot", system: { occupation: OCCUPATIONS[this.who.occupation]?.[0] ?? "", callsign: this.who.callsign.trim(), stats: { ...this.stats }, fame: this.fame, skills, flight: Object.fromEntries(Object.keys(FLIGHT).map((k) => [k, { level: s.fly(k) }])) } });
      if (!a) return;
      const jacket = (await game.packs.get(`${ID}.equipment`)?.getDocuments({ name: "Flight Jacket" }))?.[0];
      if (jacket) { const d = jacket.toObject(); delete d._id; await a.createEmbeddedDocuments("Item", [d]); }
      const own = (await this.#families()).filter((f) => this.traits[f.key]).map((f) => { const d = f.forms[this.traits[f.key]].doc.toObject(); delete d._id; return d; });
      if (own.length) await a.createEmbeddedDocuments("Item", own, { wbQuiet: true });
      await a.update({ "system.reserve.value": a.system.reserve.max }); await this.close(); a.sheet.render({ force: true }); return a;
    } finally { this.busy = false; }
  }
}
export const createPilot = () => new PilotCreator().render({ force: true });
export function creationSettings() {
  const n = (k, name, hint, def, max) => game.settings.register(ID, k, { name, hint, scope: "world", config: true, type: Number, default: def, range: { min: 0, max, step: 1 } });
  n("creationSkill", "New pilots: skill points", "The standard game gives 10.", 10, 40);
  n("creationFlight", "New pilots: flight skill points", "On top of level 1 in the four flight skills. The standard game gives 2.", 2, 12);
  n("creationCap", "New pilots: highest skill level", "The standard game stops at 2.", 2, 6);
}
