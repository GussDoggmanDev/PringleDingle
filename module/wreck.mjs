/* A destroyed plane leaves the turn order. With every turn that passes it flies on at its last speed and drops one step; at the ground it explodes and its token goes.
   Only the active GM's client does the work. What is needed is kept on the token: flags.warbirds.wreck = { combat, height, speed, initiative }. */
import { ID } from "./config.mjs";
import { heightOf, lastSpeed, coast, refreshHud } from "./flight.mjs";
import { settle } from "./ground.mjs";
import { explodeAt } from "./effects.mjs";
const on = () => game.settings.get(ID, "wrecks"), mine = () => !!game.users.activeGM?.isSelf;
const flag = (t) => t.getFlag?.(ID, "wreck") ?? null, gone = (a) => a?.type === "plane" && a.system.stateKey === "gone";
/** The wrecks still in the air of one combat. */
export function wrecksOf(combat) {
  const out = []; for (const s of game.scenes ?? []) for (const t of s.tokens ?? []) if (flag(t)?.combat === combat?.id) out.push(t); return out;
}
let line = Promise.resolve();
/** One job after another, so that two quick turns never move a wreck twice at once. */
const queue = (job) => (line = line.then(job).catch((e) => console.error("Warbirds |", e)));

async function sweep() {
  if (!on()) return;
  for (const combat of game.combats ?? []) {
    if (!combat.started) continue;
    // Shot down by mistake and put right again: back into the turn order, where it was.
    for (const t of wrecksOf(combat)) if (!gone(t.actor)) {
      const w = flag(t); await t.unsetFlag(ID, "wreck");
      if (!combat.combatants.some((c) => c.tokenId === t.id)) await combat.createEmbeddedDocuments("Combatant", [{ tokenId: t.id, sceneId: t.parent?.id, actorId: t.actorId, hidden: t.hidden, initiative: w.initiative, flags: { [ID]: { height: w.height } } }]);
    }
    const out = combat.combatants.filter((c) => gone(c.actor) && c.token && !c.getFlag?.(ID, "doomed")); if (!out.length) continue;
    for (const c of out) await c.token.setFlag(ID, "wreck", { combat: combat.id, height: heightOf(combat, c), speed: lastSpeed(c), initiative: c.initiative });
    // The flight log still closes the fight for them when it ends.
    const lost = out.flatMap((c) => [c.actor.isToken ? null : c.actor.uuid, c.actor.system.pilotActor?.uuid]).filter(Boolean);
    if (lost.length) await combat.setFlag(ID, "lost", [...new Set([...(combat.getFlag(ID, "lost") ?? []), ...lost])]);
    await combat.deleteEmbeddedDocuments("Combatant", out.map((c) => c.id));
  }
  refreshHud();
}
export const checkWrecks = () => (mine() ? queue(sweep) : null);
/** From the client that destroyed a plane. */
export const wrecked = () => (mine() ? checkWrecks() : void game.socket.emit(`system.${ID}`, { op: "wrecked" }));

/** The end: every screen draws the explosion when it hears that the token went this way. */
const crash = (t) => t.delete({ wbCrash: true });
async function fall(t) {
  const w = flag(t); if (!w) return; const height = Math.max(0, w.height - 1);
  await t.setFlag(ID, "wreck", { ...w, height }); await coast(t, w.speed); if (height === 0) await crash(t);
}
const fallAll = (id) => queue(async () => { const combat = game.combats.get(id); if (combat) await settle(combat, crash); if (!on()) return; await sweep(); if (combat) { await Promise.all(wrecksOf(combat).map(fall)); refreshHud(); } });
/** Called by whoever ended a turn. */
export const turnPassed = (combat) => (mine() ? fallAll(combat.id) : void game.socket.emit(`system.${ID}`, { op: "turnPassed", combat: combat.id }));

export function registerWrecks() {
  game.settings.register(ID, "wrecks", { name: "Destroyed planes fall from the map", hint: "A destroyed plane leaves the turn order, flies on at its last speed and drops one step with every turn that passes. At the ground it explodes and its token is removed.", scope: "world", config: true, type: Boolean, default: true });
  for (const h of ["updateActor", "updateToken", "createCombatant", "updateCombat"]) Hooks.on(h, (d) => { if (mine() && on() && (h !== "updateActor" || d.type === "plane")) { clearTimeout(soon); soon = setTimeout(checkWrecks, 60); } });
  // The fight ends with wrecks still in the air: they come down now.
  Hooks.on("deleteCombat", (combat) => { if (mine()) queue(() => Promise.all(wrecksOf(combat).map(crash))); });
  Hooks.on("deleteToken", (t, options) => { if (options?.wbCrash) explodeAt(t); refreshHud(); });
}
let soon = null;
export function wreckSocket() {
  game.socket.on(`system.${ID}`, (d) => { if (!mine()) return; if (d.op === "wrecked") checkWrecks(); if (d.op === "turnPassed") fallAll(d.combat); });
}
