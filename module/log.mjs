import { ID, SKILLS, FLIGHT, SKILL_RANKS } from "./config.mjs";
/* The flight log: one line per event, kept in a flag on the pilot or plane. Each line has its own key, so two clients can write at once. */
export const DIVIDER = "[ ----------------------------- ]";
const keeps = (a) => ["pilot", "plane"].includes(a?.type) && !a.pack;
const nameOf = (a) => a.token?.name || a.name;
const PLANE_STATS = { performance: "Performance", armour: "Armour", structureBase: "Structure", hardpoints: "hard points", threat: "Threat", radar: "Radar", epm: "EPM", super: "Super" };

/** Every line of an actor's log, oldest first. */
export function readLog(actor) {
  return Object.entries(actor.getFlag(ID, "log") ?? {}).map(([id, e]) => ({ id, ...e })).filter((e) => e.t).sort((a, b) => a.n - b.n);
}
function build(actor, lines) {
  let n = Math.max(Date.now(), (readLog(actor).at(-1)?.n ?? 0) + 1);
  return Object.fromEntries(lines.map((l) => [foundry.utils.randomID(), { n: n++, ...(typeof l === "string" ? { t: l } : l) }]));
}
export async function addLog(actor, ...lines) {
  if (!keeps(actor) || !actor.isOwner || !lines.length) return;
  return actor.update(Object.fromEntries(Object.entries(build(actor, lines)).map(([id, e]) => [`flags.${ID}.log.${id}`, e])));
}
export const removeLog = (actor, id) => actor.update({ [`flags.${ID}.log.-=${id}`]: null });

/** Combat lines go to the plane and to whoever flies it. */
async function combatLine(actor, t, once = false) {
  const c = game.combat, round = c?.started ? `${c.id}.${c.round}` : "";
  for (const a of actor.type === "plane" ? [actor, actor.system.pilotActor] : [actor]) {
    if (!keeps(a)) continue;
    if (once && (round ? readLog(a).some((e) => e.r === round && e.t === t) : readLog(a).at(-1)?.t === t)) continue;
    await addLog(a, { t, c: 1, r: round });
  }
}
export const logStrafe = (plane, target) => combatLine(plane, `${nameOf(plane)} strafed ${target}`, true);
export const hitState = (target, atk) => ({ key: target.system.stateKey, lost: target.items.get(atk.section)?.system.destroyed ?? 0 });
/** After damage is applied: shot, strafed, shot down. */
export async function logHit(actor, target, atk, before, skill) {
  const me = nameOf(actor), it = atk.targetName || target.name, sys = target.system, down = target.type === "vehicle" ? ["down", "out", "gone"] : ["out", "gone"];
  if (down.includes(sys.stateKey) && !down.includes(before.key)) {
    Hooks.callAll("warbirds.takedown", actor, target);
    if (!keeps(actor)) return;
    const verb = sys.isPerson ? "took down" : target.type === "plane" || ["airship", "zeppelin"].includes(sys.kind) ? "shot down" : sys.kind === "ship" ? "sank" : "destroyed";
    return combatLine(actor, `${me} ${verb} ${it}`);
  }
  if (!keeps(actor)) return;
  const air = actor.type === "plane";
  if (air && target.type === "vehicle") {
    await logStrafe(actor, it);
    const sub = target.items.get(atk.section);
    if (sub && sub.system.destroyed > before.lost) await combatLine(actor, `${me} knocked out ${sub.name} on ${it}`);
    return;
  }
  if (air && sys.isPerson) return logStrafe(actor, it);
  return combatLine(actor, `${me} ${skill === "closeCombat" ? "struck" : "shot"} ${it}`);
}

/** A fight is over: survivors say so, and everyone who was in it gets the line. */
export async function logCombatEnd(combat) {
  if (!game.users.activeGM?.isSelf || !(combat.round > 0)) return;
  // A token toggled in by mistake and out again was no fight.
  const list = [...combat.combatants]; if (combat.round === 1 && list.length && list.every((c) => c.initiative === null) && !(list.some((c) => c.token?.disposition > 0) && list.some((c) => c.token?.disposition < 0)) && !combat.getFlag?.(ID, "left") && !combat.getFlag?.(ID, "lost")) return;
  const book = new Map(), put = (a, t) => { if (!keeps(a)) return; const l = book.get(a) ?? book.set(a, new Set()).get(a); if (t) l.add(t); };
  for (const c of combat.combatants) {
    const a = c.actor; if (!keeps(a)) continue;
    if (c.tokenId && !c.token && !a.prototypeToken?.actorLink) continue; // its token is gone; do not write on the shared original
    const plane = a.type === "plane", alive = plane ? !(c.isDefeated || ["out", "gone"].includes(a.system.stateKey)) : a.system.state !== "Dead";
    for (const who of plane ? [a, a.system.pilotActor] : [a]) put(who, alive ? `${nameOf(a)} survived a combat operation` : "");
  }
  // Left early with Toggle Combat State.
  for (const uuid of combat.getFlag?.(ID, "left") ?? []) { const a = foundry.utils.fromUuidSync(uuid); if (a?.type) for (const who of a.type === "plane" ? [a, a.system.pilotActor] : [a]) put(who, `${nameOf(a)} survived a combat operation`); }
  // Shot down and out of the turn order before the end.
  for (const uuid of combat.getFlag?.(ID, "lost") ?? []) { const a = foundry.utils.fromUuidSync(uuid); if (a?.type) put(a, ""); }
  for (const [a, lines] of book) await addLog(a, ...[...lines].map((t) => ({ t, c: 1 })), { t: DIVIDER, c: 1, d: 1 });
}

const fighting = (a) => [...(game.combats ?? [])].some((c) => c.started && c.combatants.some((x) => x.actor === a));
/** Lines that belong to an edit of the actor itself. They travel inside the same update. */
export function logChanges(actor, changes, options) {
  if (!keeps(actor)) return;
  const get = foundry.utils.getProperty, me = nameOf(actor), src = actor._source.system, out = {}, log = readLog(actor);
  const lastFight = log.filter((e) => e.c).at(-1)?.n ?? 0;
  /* Changing the same thing again before the next fight rewrites its line, so typing and corrections leave one line. */
  const mark = (k, from, to, text) => {
    const old = log.find((e) => e.k === k && e.n > lastFight), f = old ? old.f : from;
    if (old) out[old.id] = { n: old.n, k, f, t: text(f, to) };
    else { const t = text(f, to); if (t) Object.assign(out, build(actor, [{ t, k, f }])); }
  };
  const num = (path, text) => { const to = get(changes.system ?? {}, path), from = get(src, path); if (to !== undefined && to !== null && Number(to) !== from) mark(path, from, Number(to), text); };
  if (actor.type === "pilot") {
    const up = (t) => (f, to) => (to > f ? t(to) : "");
    for (const [g, defs] of [["skills", SKILLS], ["flight", FLIGHT]]) for (const [k, [label]] of Object.entries(defs)) {
      num(`${g}.${k}.level`, up((n) => `${me} advanced ${label} to level ${n}${SKILL_RANKS[n] ? ` (${SKILL_RANKS[n]})` : ""}`));
      if (get(changes.system ?? {}, `${g}.${k}.knack`) === true && !src[g][k].knack) mark(`knack.${k}`, 0, 1, () => `${me} gained a Knack for ${label}`);
      else if (get(changes.system ?? {}, `${g}.${k}.knack`) === false && src[g][k].knack && log.some((e) => e.k === `knack.${k}` && e.n > lastFight)) mark(`knack.${k}`, 1, 0, () => "");
    }
    for (const k of ["body", "mind", "spirit"]) num(`stats.${k}`, up((n) => `${me} advanced ${k[0].toUpperCase() + k.slice(1)} to ${n}`));
    num("fame", up((n) => `${me} rose to Fame ${n}`));
    num("rank", up((n) => `${me} was promoted to Rank ${n}`));
  } else {
    if (changes.name && changes.name !== actor.name) Object.assign(out, build(actor, [`${actor.name} was renamed ${changes.name}`]));
    for (const [k, label] of Object.entries(PLANE_STATS)) num(k, (f, to) => (to === f ? "" : `${me} was modified: ${label} ${f} to ${to}`));
    const to = get(changes.system ?? {}, "structure.damage"), was = src.structure.damage;
    if (Number.isFinite(to) && to < was && (options.wbRepair || !fighting(actor))) mark("repair", was, to, (f, d) => (d <= 0 ? `${me} was fully repaired` : `${me} was partly repaired`));
  }
  for (const [id, e] of Object.entries(out)) foundry.utils.setProperty(changes, `flags.${ID}.log.${id}`, e);
}

/* Parts and equipment. Only the client that made the change writes. */
const PART = ["armament", "trait"], KIT = ["weapon", "armour", "gear"];
function gained(i) {
  const a = i.parent, me = nameOf(a);
  if (a.type === "plane") return PART.includes(i.type) ? `${me} was fitted with ${i.name}` : KIT.includes(i.type) ? `${me} was loaded with ${i.name}` : "";
  if (i.type === "feature") return i.system.kind === "disadvantage" ? `${me} took on a disadvantage: ${i.name}` : `${me} gained an advantage: ${i.name}`;
  return PART.includes(i.type) || KIT.includes(i.type) ? `${me} acquired ${i.name}` : "";
}
export function registerLog() {
  Hooks.on("createItem", (i, options, user) => {
    if (user !== game.user.id || options?.wbQuiet || !keeps(i.parent) || i.getFlag(ID, "fresh")) return;
    const t = gained(i); if (t) return addLog(i.parent, t);
  });
  // An item made with a + button is logged once it has a real name.
  Hooks.on("updateItem", async (i, changes, options, user) => {
    if (user !== game.user.id || !changes.name || !keeps(i.parent) || !i.getFlag(ID, "fresh")) return;
    const t = gained(i);
    await i.update({ [`flags.${ID}.fresh`]: false });
    if (t) await addLog(i.parent, t);
  });
  Hooks.on("deleteItem", (i, options, user) => {
    if (user !== game.user.id || options?.wbQuiet || i.parent?.type !== "plane" || !keeps(i.parent) || i.getFlag(ID, "fresh")) return;
    if (PART.includes(i.type)) return addLog(i.parent, `${nameOf(i.parent)} had ${i.name} removed`);
    if (KIT.includes(i.type)) return addLog(i.parent, `${nameOf(i.parent)} had ${i.name} unloaded`);
  });
  Hooks.on("deleteCombat", (combat) => logCombatEnd(combat));
}
