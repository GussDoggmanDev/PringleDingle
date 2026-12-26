/* Board Edition: what a pilot's standing does to the plane. All these rules live here, behind one setting. */
import { ID } from "./config.mjs";
const get = (k, d) => { try { return game.settings.get(ID, k) ?? d; } catch { return d; } };
const on = () => get("boardRules", true);
export const STANDINGS = { auto: "Automatic", player: "Player character", grunt: "Grunt", regular: "Regular", elite: "Elite" };
/** The ready-made enemy pilots. Grunts are the least skilled; from Veteran up they are elites. */
const BY_NAME = { "Green Recruit": "grunt", "Line Pilot": "grunt", "Pirate Raider": "grunt", "Ground-Attack Pilot": "regular", "Bomber Crew": "regular", Interceptor: "regular", Veteran: "elite", "Squadron Leader": "elite", Ace: "elite", Nemesis: "elite" };
/** A pilot sheet is a player character, unless it says otherwise or came from the Enemy Pilots compendium. */
function ofPilot(p) {
  const s = p.system.standing; if (s && s !== "auto") return s;
  if (!String(p._stats?.compendiumSource ?? "").startsWith(`Compendium.${ID}.pilots.`)) return "player";
  return BY_NAME[p.name] ?? (p.system.flight.piloting.level >= 3 ? "elite" : "grunt");
}
/** Who flies this plane: "player", "elite", "regular" or "grunt". A plane without a pilot is flown by an ordinary crew. */
export function standing(plane) {
  const sys = plane?.system, p = sys?.pilotActor; if (plane?.type !== "plane") return "";
  if (p) return ofPilot(p);
  const c = sys.crew ?? {}; if (c.standing && c.standing !== "auto") return c.standing;
  return BY_NAME[c.name] ?? (sys.planeClass === "courier" ? "regular" : "grunt");
}
/** Player characters and elites: boxes in front of the Structure track that cost nothing. */
export const toughness = (plane) => (on() && ["player", "elite"].includes(standing(plane)) ? 3 : 0);
/** Player characters hit the planes of grunts harder. */
export const gruntHit = (actor, target) => (on() && standing(actor) === "player" && standing(target) === "grunt" ? 1 : 0);
/** Grunts and regulars are out of their depth against players and elites: -1 to hit. */
export const outclassed = (actor, target) => on() && ["grunt", "regular"].includes(standing(actor)) && ["player", "elite"].includes(standing(target));
/** On top of that, a grunt's hit on them does 1 less in all, but never less than 1. */
export const softHit = (actor, target) => outclassed(actor, target) && standing(actor) === "grunt";
/** Elites are quicker: added to the roll for turn order, and to no other. */
export const eliteEdge = (actor) => (on() && standing(actor) === "elite" ? 1 : 0);
/** A full load. A player character's plane carries more, rounded up. */
export function fullAmmo(item) {
  const max = item.system.ammo?.max ?? 0, plane = item.parent;
  return max && item.type === "armament" && on() && standing(plane) === "player" ? max + Math.ceil((max * get("playerAmmo", 50)) / 100) : max;
}
/** Every weapon to its full load, or with "down" only the rounds that no longer fit taken out. */
export async function load(plane, down = false) {
  const ups = plane.items.filter((i) => i.type === "armament" && i.system.ammo.max > 0).map((i) => ({ _id: i.id, "system.ammo.value": down ? Math.min(i.system.ammo.value, fullAmmo(i)) : fullAmmo(i) })).filter((u) => plane.items.get(u._id).system.ammo.value !== u["system.ammo.value"]);
  if (ups.length) await plane.updateEmbeddedDocuments("Item", ups);
}
export function boardSettings(changed) {
  game.settings.register(ID, "boardRules", { name: "Board Edition rules", hint: "Player characters and elite enemies take 3 more damage; players do 1 more damage to grunts and carry more ammunition; elites get +1 to the roll for turn order. Against players and elites, grunts and regulars have −1 to hit, and grunts do 1 less damage.", scope: "world", config: true, type: Boolean, default: true, onChange: changed });
  game.settings.register(ID, "playerAmmo", { name: "Extra ammunition for players, in percent", hint: "How much more every gun, rocket, missile and bomb rack holds on a player character's plane. Rounded up, so at least 1 more.", scope: "world", config: true, type: Number, default: 50, range: { min: 0, max: 200, step: 10 }, onChange: changed });
}
