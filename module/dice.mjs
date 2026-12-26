import { groundCheck, groundResult } from "./ground.mjs";
import { shotBlocked, heightEdge, firedAt, pulledUp, onNose, attacked, fledFromSocket } from "./flight.mjs";
import { gruntHit, eliteEdge, outclassed, softHit } from "./board.mjs";
import { airAdvantage } from "./documents.mjs";
import { logStrafe, logHit, hitState } from "./log.mjs";
import { ID, tpl, SKILLS, FLIGHT, FAME_SKILLS, DEFENCES, EFFECT_TABLES, signed, clamp } from "./config.mjs";
const { DialogV2 } = foundry.applications.api;
const FDE = () => foundry.applications.ux.FormDataExtended;
const render = (n, d) => foundry.applications.handlebars.renderTemplate(tpl(n), d);
export const setting = (k) => game.settings.get(ID, k);

/* ------------------------------------------------ Reserve */
/** Whoever pays Reserve for this actor: the pilot, the plane's linked pilot, or the plane's own crew. */
export function reserveOf(actor) {
  if (!actor) return null;
  if (actor.type === "plane") {
    const p = actor.system.pilotActor;
    return p ? { actor: p, path: "system.reserve.value", value: p.system.reserve.value } : { actor, path: "system.crew.reserve", value: actor.system.crew.reserve };
  }
  if (!actor.system.reserve) return null;
  return { actor, path: "system.reserve.value", value: actor.system.reserve.value };
}
async function changeReserve(actor, n) {
  const r = reserveOf(actor);
  if (!r) return false;
  if (r.value + n < 0) { ui.notifications.warn(`${r.actor.name} does not have enough Reserve.`); return false; }
  await r.actor.update({ [r.path]: r.value + n });
  return true;
}
async function gainXp(actor, skill) {
  const p = actor?.type === "plane" ? actor.system.pilotActor : actor;
  if (p?.type !== "pilot" || !skill) return;
  const g = skill in FLIGHT ? "flight" : skill in SKILLS ? "skills" : null;
  if (g) await p.update({ [`system.${g}.${skill}.xp`]: p.system[g][skill].xp + 1 });
}

/* ------------------------------------------------ Dialog */
async function ask({ title, parts, base, difficulty = null, options = [], selects = [], knack = false, showDifficulty = true, reserve = null, note = "" }) {
  const content = await render("roll-dialog", { parts: parts.filter((p) => p.value !== 0 || p.keep), base, difficulty, options, selects, knack, showDifficulty, reserve, note, gm: game.user.isGM, secret: isPrivate() });
  return DialogV2.wait({
    window: { title, icon: "fa-solid fa-dice-d6" }, classes: ["warbirds", "wb-dialog"], position: { width: 420 }, content, rejectClose: false,
    buttons: [
      { action: "roll", label: "Roll", icon: "fa-solid fa-dice", default: true, callback: (ev, btn) => new (FDE())(btn.form).object },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", callback: () => null }
    ]
  }).then((r) => (r && typeof r === "object" ? r : null));
}

/* ------------------------------------------------ Cards */
export function derive(s) {
  s.total = s.rolled + s.base + (s.reserve ?? 0) + (s.awesome ?? 0);
  s.hasTarget = Number.isFinite(s.difficulty);
  if (s.hasTarget) { s.lead = s.total - s.difficulty; s.success = s.lead >= 0; }
  s.canCrit = s.natural === 1 && s.hasTarget && s.lead <= -3 && !s.crit;
  s.reserveLeft = 3 - (s.reserve ?? 0);
  if (s.hasTarget) s.result = s.crit ? "Critical failure" : s.threat ? (s.success ? "Clear approach" : "Under fire") : s.attack ? (s.success ? "Hit" : "Miss")
    : s.success ? (s.lead >= 4 ? "Outstanding" : s.lead === 0 ? "Just made it" : "Success") : "Failure";
  if (s.ground && s.hasTarget) s.result = groundResult(s);
  if (s.threat && s.hasTarget) s.gunners = s.success ? 0 : Math.min(3, -s.lead);
  if (s.attack && s.hasTarget) s.attack.total = s.success ? Math.max(0, s.lead + s.attack.damage) : 0;
  if (s.attack?.soft && s.attack.total > 1) s.attack.total -= 1;
  s.leadText = s.hasTarget ? signed(s.lead) : "";
  s.partsText = s.parts.filter((p) => p.value).map((p) => `${p.label} ${signed(p.value)}`).join(" · ");
  return s;
}
/** The GM's switch for private rolls. Players never have it. */
export const isPrivate = () => game.user.isGM && game.settings.get(ID, "privateRolls");
const SECRET = `<div class="wb-card wb-secret"><b aria-hidden="true">?</b><h3>Private roll</h3><p>The GM keeps this result.</p></div>`;
/** What the players see in place of a private card. */
const cover = () => ChatMessage.create({ speaker: { alias: "Game Master" }, sound: CONFIG.sounds.dice, content: SECRET, flags: { [ID]: { cover: true } } }, { rollMode: "publicroll" });
async function post(s, rolls, actor, secret = isPrivate()) {
  derive(s);
  secret = game.user.isGM && secret; s.private = secret ? (await cover()).id : "";
  const token = actor?.token ?? actor?.getActiveTokens?.()[0]?.document;
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor, token }), rolls, sound: secret ? null : CONFIG.sounds.dice,
    ...(secret ? { whisper: game.users.filter((u) => u.isGM).map((u) => u.id) } : {}),
    content: await render("card", s), flags: { [ID]: { card: s } }
  }, { rollMode: secret ? "gmroll" : game.settings.get("core", "rollMode") });
}
/** A Dogfighting roll made from the sheet is the pilot's place in the tracker for the round. */
async function toTracker(s) {
  await pulledUp(s);
  if (!s.dogfight) return;
  const a = getActor(s.actor), mine = game.combat?.combatants.filter((c) => c.actor && c.actor.uuid === s.actor) ?? [];
  for (const c of mine) if (c.isOwner) await c.update({ initiative: s.crit ? 0 : s.total + (a?.system.sa ?? 0) / 100 });
}
async function refresh(message, s) {
  derive(s);
  await message.update({ content: await render("card", s), [`flags.${ID}.card`]: s });
  await toTracker(s);
}

/** Roll 1d6 (or 2d6 keep one, for a Knack) and post the card. */
async function perform({ actor, title, sub = "", parts, base, form, difficulty, knack, skill, extra = {} }) {
  const mod = Number(form.modifier) || 0;
  const all = [...parts];
  if (mod) all.push({ label: "Modifier", value: mod });
  const reserve = clamp(Number(form.reserve) || 0, 0, 3);
  if (reserve && !(await changeReserve(actor, -reserve))) return null;
  if (reserve) await gainXp(actor, skill);
  const roll = await new Roll(knack ? (form.keep === "low" ? "2d6kl" : "2d6kh") : "1d6").evaluate();
  const res = roll.dice[0].results;
  const s = {
    title, sub, img: actor.img, actor: actor.uuid, skill: skill ?? "", parts: all, base: base + mod, rolled: roll.total, natural: roll.total,
    dice: res.map((r) => ({ face: r.result, kept: r.active !== false })), reserve, awesome: 0, difficulty: difficulty ?? null, crit: false, log: [], ...extra
  };
  return post(s, [roll, ...(extra.extraRolls ?? [])], actor, form.private);
}

/* ------------------------------------------------ Checks */
export async function rollSkill(actor, key, { fast = false, difficulty = null } = {}) {
  const sys = actor.system, flight = key in FLIGHT;
  const def = flight ? FLIGHT[key] : SKILLS[key];
  const sk = flight ? sys.flight[key] : sys.skills[key];
  const statKey = flight ? "sa" : def[1].includes(sk.stat) ? sk.stat : def[1][0];
  const statName = flight ? "SA" : statKey[0].toUpperCase() + statKey.slice(1);
  const parts = [{ label: statName, value: flight ? sys.sa : sys.stats[statKey], keep: true }, { label: def[0], value: sk.level, keep: true },
    { label: "Injury", value: sys.penalty }, { label: "Life on the Line", value: sys.life }];
  if (statKey === "body" && sys.physical) parts.push({ label: "Heavy armour", value: sys.physical });
  const useRank = setting("useRank"), word = useRank ? "Rank" : "Fame", fame = useRank ? sys.rank : sys.fame;
  const options = [];
  if (FAME_SKILLS.includes(key)) {
    if (sys.scandal && !useRank) parts.push({ label: "Scandal", value: -fame });
    else options.push({ key: "fame", label: `Use ${word} (once per session)`, value: fame });
  }
  if (key === "stealth") options.push({ key: "disguise", label: "Prepared disguise", value: 2 });
  const title = `${def[0]}`;
  const base = parts.reduce((t, p) => t + p.value, 0);
  const unskilled = sk.level === 0;
  const form = fast ? { difficulty } : await ask({ title: `${actor.name}: ${title}`, parts, base, difficulty, options, knack: sk.knack, reserve: reserveOf(actor)?.value,
    note: unskilled ? "Unskilled: the Difficulty goes up by 2." : "" });
  if (!form) return null;
  for (const o of options) if (form[o.key]) parts.push({ label: o.label.split(" (")[0], value: o.value });
  let diff = Number(form.difficulty) || null;
  if (diff && unskilled) diff += 2;
  return perform({ actor, title, sub: unskilled ? "Unskilled" : sk.note, parts, base: parts.reduce((t, p) => t + p.value, 0), form, difficulty: diff, knack: sk.knack, skill: key });
}

export async function rollStat(actor, key, opts = {}) {
  const sys = actor.system;
  const parts = [{ label: key[0].toUpperCase() + key.slice(1), value: sys.stats[key], keep: true }, { label: "Injury", value: sys.penalty }, { label: "Life on the Line", value: sys.life }];
  const base = parts.reduce((t, p) => t + p.value, 0);
  const form = opts.fast ? {} : await ask({ title: `${actor.name}: ${parts[0].label}`, parts, base, reserve: reserveOf(actor)?.value });
  if (!form) return null;
  return perform({ actor, title: `${parts[0].label} roll`, parts, base, form, difficulty: Number(form.difficulty) || null });
}
export async function rollNpc(actor, opts = {}) {
  const parts = [{ label: "Skill", value: actor.system.skillBonus, keep: true }, { label: "Injury", value: actor.system.penalty }];
  const base = parts.reduce((t, p) => t + p.value, 0);
  const form = opts.fast ? {} : await ask({ title: `${actor.name}: skill roll`, parts, base });
  if (!form) return null;
  return perform({ actor, title: "Skill roll", parts, base, form, difficulty: Number(form.difficulty) || null });
}

const PLANE_ROLLS = {
  dogfighting: ["Dogfighting", "piloting", "Highest roll gets the shot. Ties go to the higher SA."],
  disengage: ["Disengage", "piloting", "Win the opposed roll to leave the fight."],
  strafing: ["Strafing approach", "strafing", ""],
  piloting: ["Piloting", "piloting", ""],
  ew: ["Electronic Warfare", "electronicWarfare", "Lead 1–2: loser reveals their tactic. Lead 3–6: +1 attack and Defence. Lead 7+: target unaware."],
  pullup: ["Pull up", "strafing", "In combat, success climbs 3 steps of altitude. At altitude 0, missing by 3 or less is a crash landing and anything lower a crash."],
  landing: ["Landing", "piloting", ""],
  ambush: ["Ambush", "piloting", "Opposed by the target’s Awareness + SA. On a win, attack against Defence equal to Performance."],
  spot: ["Spot ambush", "", ""],
  fuel: ["Return on low fuel", "piloting", "Bingo 6, past Bingo 9."],
  bail: ["Bail out", "", "Gritty rules: 1d6 + Spirit against 5."]
};
const PLANE_DIFF = { pullup: 9, landing: 6, fuel: 6, bail: 5 };
export async function rollPlane(actor, key, { fast = false } = {}) {
  const sys = actor.system, [title, skill, sub] = PLANE_ROLLS[key], R = sys.ratings;
  const base0 = { pullup: R.strafing, landing: R.piloting, ambush: R.piloting, spot: R.awareness, fuel: R.piloting, bail: sys.pilotActor?.system.stats.spirit ?? 0 }[key] ?? R[key];
  if (key === "strafing" && sys.crippled) return void ui.notifications.warn("A Crippled aircraft cannot strafe.");
  const atGround = groundCheck(actor, key); if (atGround?.warn) return void ui.notifications.warn(atGround.warn);
  const parts = [];
  const push = (label, value, keep) => { if (value || keep) parts.push({ label, value, keep }); };
  if (["dogfighting", "disengage", "strafing", "pullup"].includes(key)) push("Performance", sys.perf, true);
  if (key === "disengage" && sys.super) push("Super", sys.super);
  if (skill) push(FLIGHT[skill][0], sys.skillLevels[skill], true);
  if (key !== "bail") push("SA", sys.sa, true); else push("Spirit", base0, true);
  if (key === "ew") push("Radar", sys.radar);
  const known = parts.reduce((t, p) => t + p.value, 0);
  if (base0 !== known) push(sys.totalPenalty && base0 - known === sys.totalPenalty ? "Damage" : "Traits and damage", base0 - known);
  if (key === "dogfighting" && sys.dogfightBonus) push("Stunt bonus", sys.dogfightBonus);
  const options = [];
  const mine = game.combat?.combatants.find((c) => c.actor && c.actor.uuid === actor.uuid), nose = key === "dogfighting" && mine ? onNose(mine) : 0;
  if (nose) push(`Enemies on your nose: ${nose}`, nose);
  if (key === "dogfighting" && mine?.initiative === null && eliteEdge(actor)) push("Elite pilot", eliteEdge(actor));
  const adv = key === "dogfighting" && mine ? airAdvantage(mine) : 0;
  if (key === "dogfighting") options.push({ key: "n1", label: "Outnumber them by 1", value: 1, checked: adv === 1 }, { key: "n2", label: "Outnumber them by 2 or more", value: 2, checked: adv === 2 }, { key: "high", label: "First roll from high altitude (BVR)", value: 1 });
  if (key === "strafing") options.push({ key: "close", label: "Cutting It Close", value: -1 }, { key: "n1", label: "One more fighter than turrets", value: 1 }, { key: "n2", label: "Two or more extra fighters", value: 2 });
  if (key === "ew") options.push({ key: "high", label: "High altitude", value: -2 }, { key: "ctrl", label: "Weapons controller / AWACS", value: 2 }, { key: "drag", label: "Carry-over from Drag or losing low", value: -2 });
  let difficulty = PLANE_DIFF[key] ?? null, threat = false, targetName = "";
  if (key === "strafing") {
    const t = game.user.targets.first()?.actor;
    if (t && Number.isFinite(t.system.threatTotal)) { difficulty = t.system.threatTotal; targetName = game.user.targets.first().name || t.name; threat = true; }
  }
  const base = parts.reduce((t, p) => t + p.value, 0);
  const form = fast ? { difficulty, n1: adv === 1, n2: adv === 2 } : await ask({ title: `${actor.name}: ${title}`, parts, base, difficulty, options, reserve: reserveOf(actor)?.value,
    note: key === "strafing" ? (threat ? `Target: ${targetName}, Threat ${difficulty}` : "Target a token to use its Threat, or type it as the Difficulty.") : sub });
  if (!form) return null;
  for (const o of options) if (form[o.key]) parts.push({ label: o.label, value: o.value });
  const raw = form.difficulty; const diff = raw === "" || raw === null || raw === undefined ? null : Number(raw);
  const msg = await perform({ actor, title, sub: targetName ? `against ${targetName}` : sub, parts, base: parts.reduce((t, p) => t + p.value, 0), form, difficulty: diff, skill,
    extra: { threat: key === "strafing" && diff !== null, dogfight: key === "dogfighting", pullup: key === "pullup", ...(atGround ? { ground: atGround.mark } : {}) } });
  if (msg) await toTracker(msg.getFlag(ID, "card"));
  if (msg && key === "strafing" && targetName) await logStrafe(actor, targetName);
  if (msg && key === "dogfighting" && sys.dogfightBonus && actor.isOwner) await actor.update({ "system.dogfightBonus": 0 });
  return msg;
}

/* ------------------------------------------------ Attacks */
export function targetInfo(actor) {
  const t = game.user.targets.first(); const a = t?.actor;
  return a && a !== actor ? { token: t, actor: a, name: t.name } : null;
}
async function resolveDefence(target, { stance, section, missile, ignoresEpm }) {
  const sys = target.system;
  if (target.type === "plane") {
    let v = sys.defences[stance] ?? sys.defences.break, roll = null;
    if (stance === "stunt") { roll = await new Roll("1d6").evaluate(); v += roll.total; }
    if (missile && !ignoresEpm && stance !== "ambush") v += sys.epm;
    return { value: v, roll, label: DEFENCES[stance].split(" (")[0] + (roll ? ` ${roll.total}${signed(v - roll.total)}` : "") };
  }
  if (target.type === "vehicle" && section && section !== "main") {
    const s = target.items.get(section);
    if (s) return { value: s.system.defence, roll: null, label: s.name };
  }
  return { value: sys.defence, roll: null, label: "Defence" };
}
/** A random hit location from the target's 1d6 table. */
export async function randomSection(target) {
  const roll = await new Roll("1d6").evaluate();
  const s = target.items.find((i) => i.type === "subsystem" && roll.total >= i.system.hitMin && roll.total <= i.system.hitMax);
  return { roll, id: s?.id ?? "main", name: s?.name ?? "Main Structure" };
}

/** Attack with an armament (plane), weapon (person) or subsystem guns (vehicle). */
export async function rollAttack(actor, item, { fast = false } = {}) {
  const sys = actor.system, w = item.system, tgt = targetInfo(actor), air = item.type !== "weapon";
  const missile = w.category === "missile";
  if (w.ammo?.max > 0 && w.ammo.value <= 0) return void ui.notifications.warn(`${item.name} is out of ammunition.`);
  if (item.type === "subsystem" && w.disabled) return void ui.notifications.warn(`${item.name}: all destroyed.`);
  const blocked = shotBlocked(actor, item, tgt); if (blocked) return void ui.notifications.warn(blocked);
  const parts = []; let skill = "", damage = w.damage, grunt = 0, soft = false, shots = w.attacks ?? 1;
  const push = (label, value, keep) => parts.push({ label, value, keep });
  if (item.type === "armament") {
    const gunLike = ["gun", "turret"].includes(w.category);
    skill = gunLike ? "gunnery" : "ordinance";
    if (w.category === "turret" && sys.planeClass === "fighter") { push("Gunner", Math.max(0, sys.skillLevels.gunnery - 2), true); push("Damage", sys.penalty); skill = ""; }
    else {
      push(FLIGHT[skill][0], sys.skillLevels[skill], true); push("SA", sys.sa, true);
      const rest = sys.ratings[skill] - sys.skillLevels[skill] - sys.sa; push("Traits and damage", rest);
    }
    if (w.category === "turret" && sys.planeClass === "courier") push("Manoeuvring", { break: -1, escape: -3 }[sys.stance] ?? 0);
    if (missile) push("Radar", sys.radar);
    if (w.category === "gun") damage += sys.mods.gunDamage;
    grunt = tgt ? gruntHit(actor, tgt.actor) : 0; damage += grunt;
    if (tgt && outclassed(actor, tgt.actor)) { push("Outclassed", -1); soft = softHit(actor, tgt.actor); }
  } else if (item.type === "subsystem") push("Gunners", w.attack, true);
  else if (actor.type === "npc") { push("Attack", sys.attackBonus, true); push("Injury", sys.penalty); push("Life on the Line", sys.life); }
  else {
    skill = w.skill; push("Body", sys.stats.body, true); push(SKILLS[skill][0], sys.skills[skill].level, true);
    push("Injury", sys.penalty); push("Life on the Line", sys.life); push("Heavy armour", sys.physical);
  }
  push("Accuracy", w.accuracy ?? 0);
  const edge = heightEdge(actor, tgt); if (edge) push(edge > 0 ? "Target is below you" : "Target is above you", edge);
  const options = [], selects = [];
  const t = tgt?.actor;
  if (t?.type === "plane") selects.push({ key: "stance", label: "Target’s Defence", value: t.system.stance, choices: Object.entries(DEFENCES).map(([k, l]) => ({ k, l: k === "stunt" ? `${l}: 1d6${signed(t.system.defences.stunt)}` : `${l}: ${t.system.defences[k]}` })) });
  if (t?.type === "vehicle") {
    const subs = t.items.filter((i) => i.type === "subsystem");
    if (subs.length) selects.push({ key: "section", label: "Aim at", value: skill === "ordinance" && !/torpedo/i.test(item.name) && !sys.parent.items.some((i) => i.name.startsWith("Advanced Bombsight")) ? "random" : "main",
      choices: [{ k: "random", l: "Random (1d6)" }, { k: "main", l: `Main Structure: ${t.system.defence}` }, ...subs.map((i) => ({ k: i.id, l: `${i.name}: ${i.system.defence}` }))] });
  }
  selects.push({ key: "gang", label: "Attackers already on this target", value: "0", choices: [{ k: "0", l: "None" }, { k: "1", l: "One: +1" }, { k: "2", l: "Two or more: +2" }] });
  if (item.type === "armament") {
    if (sys.hold) options.push({ key: "hold", label: `Held fire`, value: sys.hold, checked: true });
    options.push({ key: "close", label: "Cutting It Close", value: 1 }, { key: "ew", label: missile ? "Won Electronic Warfare by 3+" : "Scissors", value: 1 });
    if (missile) options.push({ key: "press", label: "Press tactic", value: 1 });
  }
  if (air && t?.system.isPerson && !w.antiPersonnel) options.push({ key: "small", label: "Person-sized target", value: -2, checked: true });
  if (item.type === "weapon") {
    options.push({ key: "aim", label: "Aimed for a round", value: 1 }, { key: "sur", label: "Surprise", value: 2 }, { key: "charge", label: "Charging", value: 1 }, { key: "called", label: "Called shot (needs Lead 3, damage −3)", value: 0 });
    if (w.skill === "shooting") options.push({ key: "prone", label: "Shooting from prone", value: 1 }); else options.push({ key: "unarmed", label: "Unarmed against an armed target", value: -1 });
    options.push({ key: "dark", label: "Darkness", value: w.skill === "shooting" ? -2 : -1 });
  }
  if (w.slowOnly && t && (t.system.perf ?? 0) >= 2) ui.notifications.warn(`${item.name} can only hit targets with Performance 0 or 1.`);
  const knack = actor.type === "pilot" && sys.skills[skill]?.knack;
  const base = parts.reduce((a, p) => a + p.value, 0);
  const manual = !tgt;
  const form = fast ? { stance: t?.system.stance, section: selects.find((s) => s.key === "section")?.value, gang: "0", hold: !!sys.hold, small: options.some((o) => o.key === "small") }
    : await ask({ title: `${actor.name}: ${item.name}`, parts, base, options, selects, knack, showDifficulty: manual, reserve: reserveOf(actor)?.value,
      note: tgt ? `Target: ${tgt.name}. Damage Lead ${signed(damage)}${w.ap ? `, AP ${w.ap}` : ""}${grunt ? ", with +1 against a grunt" : ""}${soft ? ". A grunt does 1 less damage in all, never below 1" : ""}.` : "No target selected. Type the target’s Defence, or target a token first." });
  if (!form) return null;
  for (const o of options) if (form[o.key] && o.value) parts.push({ label: o.label, value: o.value });
  const gang = Number(form.gang) || 0; if (gang) parts.push({ label: "Ganging up", value: gang });
  if (form.called) damage -= 3;
  if (w.ammo?.max > 0) {
    shots = Math.min(shots, w.ammo.value);
    await item.update({ "system.ammo.value": w.ammo.value - shots });
  }
  if (item.type === "armament" && sys.hold && actor.isOwner) await actor.update({ "system.hold": 0 });
  const total = parts.reduce((a, p) => a + p.value, 0);
  let last = null;
  for (let n = 0; n < shots; n++) {
    let difficulty = form.difficulty !== undefined && form.difficulty !== "" && form.difficulty !== null ? Number(form.difficulty) : null, defLabel = "Defence", extraRolls = [], section = form.section;
    let sectionName = "";
    if (t) {
      if (section === "random") { const r = await randomSection(t); section = r.id; sectionName = `${r.name} (rolled ${r.roll.total})`; extraRolls.push(r.roll); }
      else if (section && section !== "main") sectionName = t.items.get(section)?.name ?? "";
      const d = await resolveDefence(t, { stance: form.stance, section, missile, ignoresEpm: w.ignoresEpm });
      difficulty = d.value; defLabel = d.label; if (d.roll) extraRolls.push(d.roll);
    }
    const effect = w.ammoEffect || (w.category === "gun" ? sys.gunEffect : "") || "";
    last = await perform({
      actor, title: item.name + (shots > 1 ? ` ${n + 1}/${shots}` : ""), sub: tgt ? `against ${tgt.name}${sectionName ? `, ${sectionName}` : ""}` : "", parts, base: total,
      form: n ? { ...form, reserve: 0 } : form, difficulty, knack, skill,
      extra: {
        img: item.img, diffLabel: defLabel, extraRolls,
        attack: { damage, grunt, soft, ap: w.ap ?? 0, bullet: !!w.bullet, scale: air ? "air" : "person", target: t?.uuid ?? "", targetName: tgt?.name ?? "", section: section ?? "main", effect, effectLabel: EFFECT_TABLES[effect]?.label ?? "", stance: form.stance ?? "", stunt: form.stance === "stunt" && t?.type === "plane", called: !!form.called }
      }
    });
  }
  if (edge) await firedAt(actor, tgt, edge);
  if (tgt) await attacked(tgt, form.stance);
  return last;
}

/* ------------------------------------------------ Damage */
/** Apply raw damage (before armour) to an actor. Returns a line of text for the card. */
export async function applyDamage(target, atk, attacker = null) {
  const sys = target.system; let raw = atk.total ?? 0;
  if (sys.isPerson) {
    if (atk.scale === "air") raw *= 3;
    const resist = atk.bullet ? sys.resistBullet : sys.resist;
    let dealt = Math.max(0, raw - Math.max(0, resist - (atk.ap ?? 0)));
    if (sys.thug) dealt = Math.max(1, dealt);
    await target.update({ "system.health.damage": sys.health.damage + dealt });
    return `${target.name}: ${dealt} damage after Resist ${resist}. ${target.system.state}.`;
  }
  if (atk.scale === "person") raw = Math.round(raw / 3);
  const pilot = attacker?.type === "plane" ? attacker.system.pilotActor : null;
  const credit = async (k) => { if (pilot?.isOwner) await pilot.update({ [`system.kills.${k}`]: pilot.system.kills[k] + 1 }); };
  if (target.type === "vehicle" && atk.section && atk.section !== "main") {
    const sub = target.items.get(atk.section), s = sub?.system;
    if (sub && !s.disabled) {
      const dealt = Math.max(0, raw - Math.max(0, s.armour - atk.ap));
      const dmg = s.structure.damage + dealt;
      if (dmg < s.structure.max) { await sub.update({ "system.structure.damage": dmg }); return `${sub.name}: ${dealt} damage after Armour ${s.armour}.`; }
      const before = Math.floor(s.destroyed / s.lossPer), destroyed = s.destroyed + 1;
      await sub.update({ "system.destroyed": destroyed, "system.structure.damage": destroyed >= s.count ? s.structure.max : 0 });
      await credit("surface");
      const lost = Math.floor(destroyed / s.lossPer) - before;
      if (lost > 0) await target.update({ "system.structure.damage": sys.structure.damage + lost });
      return `${sub.name} disabled (${destroyed}/${s.count}).${lost > 0 ? ` Main Structure takes ${lost}. Threat is now ${target.system.threatTotal}.` : ""}`;
    }
  }
  const front = target.type === "plane" && sys.strafingRun && atk.stance === "shoot" ? sys.mods.armourFront : 0, armour = sys.armourTotal + front;
  const dealt = Math.max(0, raw - Math.max(0, armour - atk.ap));
  const was = sys.stateKey, bad = (k) => (target.type === "plane" ? ["out", "gone"] : ["down", "out", "gone"]).includes(k);
  await target.update({ "system.structure.damage": sys.structure.damage + dealt });
  if (bad(target.system.stateKey) && !bad(was)) await credit(target.type === "plane" ? "air" : "surface");
  return `${target.name}: ${dealt} damage after Armour ${armour}${atk.ap ? ` (AP ${atk.ap})` : ""}. ${target.system.state}.`;
}

/* ------------------------------------------------ Card buttons */
const getActor = (uuid) => { try { return uuid ? foundry.utils.fromUuidSync(uuid) : null; } catch { return null; } };
export function cardRights(s, user = game.user) {
  const own = (a) => !!a?.testUserPermission(user, "OWNER");
  const a = getActor(s.actor), t = getActor(s.attack?.target);
  return { reveal: user.isGM && !!s.private, reserve: own(a), crit: own(a), effect: own(a), awesome: user.isGM, damage: user.isGM || own(t) || own(a), defend: own(t), stuntbonus: own(t) || user.isGM };
}
async function execute(message, action, user) {
  const s = foundry.utils.deepClone(message.getFlag(ID, "card"));
  if (!s || !cardRights(s, user)[action]) return;
  derive(s);
  const actor = getActor(s.actor), target = getActor(s.attack?.target);
  if (action === "reveal") {
    // Everyone may read it now, and the question mark goes.
    await game.messages.get(s.private)?.delete(); s.private = ""; await message.update({ whisper: [], blind: false });
  } else if (action === "reserve") {
    if (s.reserveLeft <= 0 || !(await changeReserve(actor, -1))) return;
    if (!s.reserve) await gainXp(actor, s.skill);
    s.reserve = (s.reserve ?? 0) + 1;
  } else if (action === "awesome") {
    if (s.awesome) return;
    s.awesome = 1; await changeReserve(actor, 1); await gainXp(actor, s.skill); s.log.push({ t: "Awesome: +1, 1 Reserve and 1 XP." });
  } else if (action === "crit") {
    if (!s.canCrit) return;
    s.crit = true; await changeReserve(actor, 1); await gainXp(actor, s.skill); s.log.push({ t: "Critical failure accepted: 1 Reserve and 1 XP. The GM adds a complication." });
  } else if (action === "defend") {
    if ((s.defended ?? 0) >= 3 || !(await changeReserve(target, -1))) return;
    s.defended = (s.defended ?? 0) + 1; s.difficulty += 1;
  } else if (action === "damage") {
    if (s.attack.applied || !target) return;
    const before = hitState(target, s.attack);
    s.attack.applied = true; s.log.push({ t: await applyDamage(target, s.attack, actor) });
    if (actor) await logHit(actor, target, s.attack, before, s.skill);
  } else if (action === "stuntbonus") {
    if (s.attack.stuntGiven) return;
    s.attack.stuntGiven = true; await target.update({ "system.dogfightBonus": 1 }); s.log.push({ t: `${target.name} gets +1 to the next Dogfighting roll.` });
  } else if (action === "effect") {
    if (s.attack.effectUsed || !(await changeReserve(actor, -1))) return;
    s.attack.effectUsed = true;
    const roll = await new Roll("1d6").evaluate(), t = EFFECT_TABLES[s.attack.effect];
    s.log.push({ t: `${t.label}, rolled ${roll.total}: `, h: roll.total === 6 ? t.high : t.low });
  }
  await refresh(message, s);
}
export async function cardAction(message, action) {
  const s = message.getFlag(ID, "card"); if (!s) return;
  const a = getActor(s.actor), t = getActor(s.attack?.target);
  const needs = { damage: [t, a?.type === "plane" ? a : null], defend: [t], stuntbonus: [t] }[action] ?? [a];
  const local = game.user.isGM || (message.isOwner && needs.every((x) => !x || x.isOwner));
  if (local) return execute(message, action, game.user);
  if (!game.users.activeGM) return void ui.notifications.warn("A GM must be connected for this.");
  game.socket.emit(`system.${ID}`, { op: "card", message: message.id, action, user: game.user.id });
}
const queue = { p: Promise.resolve() };
export function registerSocket() {
  game.socket.on(`system.${ID}`, (d, senderId) => {
    if (!game.users.activeGM?.isSelf) return;
    if (d.op === "fled") return void fledFromSocket(d);
    if (d.op !== "card") return;
    const user = game.users.get(senderId ?? d.user), msg = game.messages.get(d.message);
    if (user && msg) queue.p = queue.p.then(() => execute(msg, d.action, user)).catch(console.error);
  });
}
export function onRenderMessage(message, html) {
  // The GM has the real card right below, so the question mark is for the players only.
  if (message.getFlag?.(ID, "cover")) { html.classList.add("wb-message"); html.style.display = game.user.isGM ? "none" : ""; return; }
  const s = message.getFlag?.(ID, "card"); if (!s) return;
  html.classList.add("wb-message");
  const rights = cardRights(s);
  for (const b of html.querySelectorAll("[data-card-action]")) {
    if (!rights[b.dataset.cardAction]) { b.remove(); continue; }
    b.addEventListener("click", async (ev) => { ev.preventDefault(); b.disabled = true; try { await cardAction(message, b.dataset.cardAction); } finally { b.disabled = false; } });
  }
  const bar = html.querySelector(".wb-card-actions"); if (bar && !bar.children.length) bar.remove();
}
