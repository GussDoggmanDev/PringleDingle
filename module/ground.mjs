/* The ground. A plane at altitude 0 has one roll a round to save itself: Pull up, or Land when it is Crippled. What it earns happens at the end of its turn, so Reserve can still change the roll.
   The roll is kept on the combatant: flags.warbirds.groundRoll = { round, id, land, total, difficulty, crit }. The GM's client carries out the end: flags.warbirds.doomed = "safe" | "rough" | "crash". */
import { ID } from "./config.mjs";
import { altitude, aloft, coast, CLIMB, refreshHud } from "./flight.mjs";
import { destroyed, pilotName, planeName } from "./bail.mjs";
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
/** Lead of -3 to -1 on a Pull up is a crash landing; anything lower is a crash. */
export const ROUGH = -3;
export const SURFACES = { land: ["Land", "Planes can crash-land", "fa-mountain"], water: ["Water", "Nowhere to land: every crash is a full crash", "fa-water"], murk: ["The Murk", "Nowhere to land: every crash is a full crash", "fa-smog"] };
/** What is under the map: kept on the scene. */
export const surfaceOf = (scene) => { const s = scene?.getFlag?.(ID, "surface"); return s in SURFACES ? s : "land"; };
export const sceneOf = (combat) => combat?.combatants.find((c) => c.token?.parent)?.token.parent ?? canvas?.scene ?? null;
const solid = (c) => surfaceOf(c.token?.parent) === "land";
export const isLow = (combat, c) => aloft(c) && altitude(combat, c) === 0;
const tracked = (combat) => !!combat?.started && combat.groundRounds !== null && game.settings.get(ID, "flightRules");
export const groundRoll = (combat, c) => { const r = c.getFlag(ID, "groundRoll"); return r?.round === combat.round ? r : null; };
export const mustLand = (c) => !!c.actor.system.crippled;
/** What will happen to this plane at the end of its turn, as things stand: null, "safe", "rough" or "crash". */
export function fateOf(combat, c) {
  if (!tracked(combat) || !isLow(combat, c)) return null;
  const r = groundRoll(combat, c); if (!r || r.crit) return "crash";
  const lead = r.total - r.difficulty; if (lead >= 0 && !r.land) return null;
  const fate = lead >= 0 ? "safe" : !r.land && lead >= ROUGH ? "rough" : "crash";
  return solid(c) ? fate : "crash";
}
export const FATES = { safe: "lands safely", rough: "crash-lands", crash: "crashes" };

/** Before a Pull up or a Landing: is it the roll that decides over this plane? Gives { warn } when it may not be made, { mark } to put on the card when it counts, or nothing. */
export function groundCheck(actor, key) {
  const combat = game.combat; if (!["pullup", "landing"].includes(key) || !tracked(combat)) return null;
  const c = combat.combatants.find((x) => x.actor?.uuid === actor.uuid && isLow(combat, x)); if (!c) return null;
  if (groundRoll(combat, c)) return { warn: `${c.name} has already rolled this round. Reserve can still be added on the card.` };
  if (key === "landing" && !mustLand(c)) return null;
  if (key === "pullup" && mustLand(c)) return { warn: `${c.name} is Crippled and cannot pull up. It has to land.` };
  if (key === "landing" && !solid(c)) return { warn: `There is nowhere to land: the map is over ${surfaceOf(c.token?.parent) === "water" ? "water" : "the Murk"}.` };
  return { mark: { id: foundry.utils.randomID(), land: key === "landing", solid: solid(c) } };
}
/** The word on the card for such a roll. */
export function groundResult(s) {
  if (s.crit) return "Critical failure: crash"; if (s.lead >= 0) return s.ground.land ? "Safe landing" : "Pulls up";
  return !s.ground.land && s.lead >= ROUGH && s.ground.solid ? "Crash landing" : "Crash";
}
/** Keep the roll with the plane, now and again whenever Reserve changes it. */
export async function keepRoll(s) {
  const combat = game.combat; if (!s?.ground || !tracked(combat)) return;
  for (const c of combat.combatants) if (c.actor?.uuid === s.actor && c.isOwner) {
    const old = groundRoll(combat, c); if (old ? old.id !== s.ground.id : !isLow(combat, c)) continue;
    await c.update({ [`flags.${ID}.groundRoll`]: { round: combat.round, id: s.ground.id, land: s.ground.land, total: s.total, difficulty: s.difficulty ?? (s.ground.land ? 6 : 9), crit: !!s.crit } });
  }
}

/** Told to everybody when planes reach the ground. */
export function mustAct(list) {
  const line = (l, t) => (l.length ? `<p><b>${l.map((c) => esc(c.name)).join(", ")}</b> ${t}</p>` : ""), lame = list.filter(mustLand), hard = lame.filter(solid), lost = lame.filter((c) => !solid(c)), rest = list.filter((c) => !mustLand(c)), rough = rest.some(solid);
  return ChatMessage.create({ content: `<div class="wb-card wb-ground"><h3>At the ground</h3>${line(rest, `must pull up before the end of ${rest.length > 1 ? "their turns" : "its turn"}: 1d6 + Performance + Strafing + SA against 9. Success climbs ${CLIMB}. ${rough ? "6 to 8 is a crash landing, 5 or less a crash." : "Failure is a crash."}`)}${line(hard, "cannot pull up and must land: 1d6 + Piloting + SA against 6. Failure is a crash.")}${line(lost, "cannot pull up and has nowhere to land. Time to eject.")}</div>` });
}
/** Ending the turn at the ground without a roll is a crash, so make sure. True: go on and end the turn. */
export async function mayEnd(combat, c) {
  if (!c?.isOwner || fateOf(combat, c) !== "crash" || groundRoll(combat, c)) return true;
  const land = mustLand(c), can = !land || solid(c), verb = land ? "Land" : "Pull up";
  const go = await foundry.applications.api.DialogV2.wait({
    window: { title: "At the ground", icon: "fa-solid fa-triangle-exclamation" }, classes: ["warbirds", "wb-dialog"], position: { width: 430 }, rejectClose: false,
    content: `<div class="wb-roll"><p class="wb-ejectq">${esc(c.name)} is about to crash!</p><p>${can ? `It has not rolled to ${verb.toLowerCase()} yet.` : "It is Crippled and there is nowhere to land."} Ending the turn now is a crash.</p></div>`,
    buttons: [...(can ? [{ action: "roll", label: verb, icon: "fa-solid fa-plane-up", default: true, callback: () => "roll" }] : []), { action: "end", label: "End the turn", icon: "fa-solid fa-burst", callback: () => "end" }, { action: "wait", label: "Not yet", icon: "fa-solid fa-xmark", callback: () => "wait" }]
  });
  if (go === "roll") await game.warbirds.dice.rollPlane(c.actor, land ? "landing" : "pullup");
  return go === "end";
}
/** The turn of this plane is over: write down what happens to it. Written before the turn passes, so that a new round leaves it out. */
export async function judge(combat, c) { const fate = c?.isOwner ? fateOf(combat, c) : null; if (fate) await c.update({ [`flags.${ID}.doomed`]: fate }); }

const say = (icon, text, bad) => ChatMessage.create({ content: `<div class="wb-card wb-eject ${bad ? "wb-lost" : ""}"><i class="fa-solid ${icon}" aria-hidden="true"></i><p>${text}</p></div>` });
const more = (combat, key, list) => { const l = list.filter(Boolean); return l.length ? combat.setFlag(ID, key, [...new Set([...(combat.getFlag(ID, key) ?? []), ...l])]) : null; };
/** The GM decides how the pilot came out of a crash landing. */
async function injuries(plane) {
  const pilot = plane.system.pilotActor; if (!pilot) return; const line = !!pilot.system.lifeOnLine;
  const r = await foundry.applications.api.DialogV2.wait({
    window: { title: "Crash landing", icon: "fa-solid fa-user-injured" }, classes: ["warbirds", "wb-dialog"], position: { width: 460 }, rejectClose: false,
    content: `<div class="wb-roll"><p class="wb-ejectq">${esc(pilotName(plane))} survives the crash landing.</p><p>How badly hurt?${line ? " Their Life is on the Line: by the book they pass out after the landing." : ""}</p></div>`,
    buttons: [{ action: "ok", label: "Unhurt", icon: "fa-solid fa-check", default: !line, callback: () => "ok" }, { action: "down", label: "Down but Not Out", icon: "fa-solid fa-user-injured", callback: () => "down" }, { action: "out", label: "Out of the Fight", icon: "fa-solid fa-bed", default: line, callback: () => "out" }]
  });
  if (r !== "down" && r !== "out") return;
  const h = pilot.system.health, to = Math.max(h.damage, h.max + (r === "out" ? 1 : 0)); await pilot.update({ "system.health.damage": to });
  await say("fa-user-injured", `<b>${esc(pilotName(plane))}</b> is ${r === "out" ? "Out of the Fight" : "Down but Not Out"} after the crash landing.`, true);
}
/** GM's client: the planes whose turn ended at the ground. crash(token) is how a token blows up and goes. */
export async function settle(combat, crash) {
  for (const c of [...combat.combatants]) {
    const fate = c.getFlag?.(ID, "doomed"), plane = c.actor, token = c.token; if (!fate || !plane) continue;
    const name = esc(planeName(plane)), st = plane.system.structure, dead = (st.max - (st.extra ?? 0)) * 2 + (st.extra ?? 0), own = plane.isToken ? null : plane.uuid;
    if (fate === "crash") {
      await more(combat, "lost", [own, plane.system.pilotActor?.uuid]); await combat.deleteEmbeddedDocuments("Combatant", [c.id]);
      const where = { land: "into the ground", water: "into the sea", murk: "into the Murk" }[surfaceOf(token?.parent)];
      await say("fa-burst", `<b>${name}</b> crashes ${where}!`, true);
      if (plane.system.stateKey !== "gone") await plane.update({ "system.structure.damage": Math.max(st.damage, dead) }); else destroyed(plane);
      // A token's own plane is looked up by its token when a player is asked, so leave it a moment.
      if (plane.isToken) await new Promise((r) => setTimeout(r, 700));
      if (token) await crash(token); continue;
    }
    await more(combat, "left", [own ?? plane.uuid]); await combat.deleteEmbeddedDocuments("Combatant", [c.id]);
    if (fate === "rough") await plane.update({ "system.structure.damage": Math.max(st.damage, Math.min(st.max + 1, dead - 1)) });
    if (token) await coast(token, 2);
    await say("fa-plane-arrival", fate === "safe" ? `<b>${name}</b> is Crippled, but <b>${esc(pilotName(plane))}</b> brings it down safely.` : `<b>${name}</b> crash-lands and skids to a stop.`);
    if (fate === "rough") injuries(plane).catch(console.error);
  }
  refreshHud();
}
