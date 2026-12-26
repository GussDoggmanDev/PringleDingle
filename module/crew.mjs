/* Ready-made enemy pilots. Putting one in a plane copies its skills into that plane's own crew values, so one template serves a whole squadron and nobody shares Reserve. */
import { ID, FLIGHT } from "./config.mjs";
const PACK = `${ID}.pilots`;
/** A pilot straight from the Enemy Pilots compendium. One imported into the world is a person of its own and is linked like any other. */
export const isTemplate = (doc) => doc?.type === "pilot" && doc.pack === PACK;
export const isTemplateUuid = (uuid) => String(uuid ?? "").startsWith(`Compendium.${PACK}.`);
export async function enemyPilots() {
  const pack = game.packs.get(PACK); if (!pack) return [];
  return (await pack.getDocuments()).filter((d) => d.type === "pilot").sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}
export const crewOf = (doc) => ({ name: doc.name, standing: doc.system.standing, sa: doc.system.sa, reserve: doc.system.reserve.value, ...Object.fromEntries(Object.keys(FLIGHT).map((k) => [k, doc.system.flight[k].level])) });
/** Seat a template in one plane or several. */
export async function seat(planes, doc) {
  const list = planes.filter((p) => p?.type === "plane" && p.isOwner); if (!list.length) return;
  for (const p of list) await p.update({ "system.pilot": "", "system.crew": crewOf(doc) });
  ui.notifications.info(`${doc.name} now flies ${list.length === 1 ? list[0].token?.name ?? list[0].name : `${list.length} planes`}.`);
}
