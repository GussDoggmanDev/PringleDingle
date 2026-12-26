/* "Eject?" when a plane is destroyed. The question goes to whoever controls the plane; the answer is a line in chat. */
import { ID } from "./config.mjs";
import { standing } from "./board.mjs";
import { isPrivate } from "./dice.mjs";
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
export const planeName = (p) => p.token?.name || p.name;
export const pilotName = (p) => p.system.pilotActor?.name ?? `The pilot of ${planeName(p)}`;
/** The player whose character flies it, then any player who owns it, then the GM. */
export function controller(plane) {
  const own = game.users.filter((u) => u.active && !u.isGM && plane.testUserPermission(u, "OWNER")), pilot = plane.system.pilot;
  return own.find((u) => pilot && u.character?.uuid === pilot) ?? own[0] ?? game.users.activeGM ?? null;
}
/** Life on the Line: there is no time to bail out. */
const onTheLine = (plane) => !!plane.system.pilotActor?.system.lifeOnLine;
async function dies(plane) {
  const p = plane.system.pilotActor, h = p.system.health; await p.update({ "system.health.damage": Math.max(h.damage, h.max * 2) });
  return ChatMessage.create({ speaker: { alias: planeName(plane) }, content: `<div class="wb-card wb-eject wb-lost"><i class="fa-solid fa-skull" aria-hidden="true"></i><p><b>${esc(p.name)}</b> put their Life on the Line and goes down with <b>${esc(planeName(plane))}</b>.</p></div>` }, { rollMode: "publicroll" });
}
/** Called once, on the client that did the damage. */
export function destroyed(plane) {
  const u = onTheLine(plane) ? game.users.activeGM : controller(plane); if (!u) return;
  return u.id === game.user.id ? ask(plane) : void game.socket.emit(`system.${ID}`, { op: "eject", plane: plane.uuid, user: u.id });
}
const open = new Set();
export async function ask(plane) {
  if (onTheLine(plane)) return void (await dies(plane));
  if (open.has(plane.uuid)) return; open.add(plane.uuid);
  try {
    const who = pilotName(plane), go = await foundry.applications.api.DialogV2.wait({
      window: { title: "Eject?", icon: "fa-solid fa-parachute-box" }, classes: ["warbirds", "wb-dialog", "wb-ejectbox"], position: { width: 400 }, rejectClose: false,
      content: `<div class="wb-roll"><p class="wb-ejectq">${esc(planeName(plane))} is going down!</p><p>Does ${esc(who[0].toLowerCase() === "t" && !plane.system.pilotActor ? who[0].toLowerCase() + who.slice(1) : who)} eject?</p></div>`,
      buttons: [{ action: "eject", label: "Eject!", icon: "fa-solid fa-parachute-box", default: true, callback: () => "eject" }, { action: "stay", label: "Stay with the plane", icon: "fa-solid fa-xmark", callback: () => "stay" }]
    });
    if (go === "eject") return await eject(plane);
  } finally { open.delete(plane.uuid); }
}
/** Players and elites always make it. Everyone below Veteran rolls 1d6, and a 1 or a 2 is too late. */
export async function eject(plane) {
  const who = pilotName(plane), sure = ["player", "elite"].includes(standing(plane)), roll = sure ? null : await new Roll("1d6").evaluate(), out = !roll || roll.total > 2, hush = isPrivate();
  const text = out ? `<b>${esc(who)}</b> ejects right on time!` : `<b>${esc(who)}</b> fails to eject... <b>${esc(planeName(plane))}</b> crashes and burns...`;
  return ChatMessage.create({ speaker: { alias: planeName(plane) }, ...(roll && !hush ? { rolls: [roll], sound: CONFIG.sounds.dice } : {}),
    content: `<div class="wb-card wb-eject ${out ? "" : "wb-lost"}"><i class="fa-solid ${out ? "fa-parachute-box" : "fa-fire"}" aria-hidden="true"></i><p>${text}</p>${roll && !hush ? `<small>1d6: ${roll.total}</small>` : ""}</div>` }, { rollMode: "publicroll" });
}
export function registerBail() {
  game.socket.on(`system.${ID}`, async (d) => { if (d.op !== "eject" || d.user !== game.user.id) return; const p = await foundry.utils.fromUuid(d.plane); if (p?.type === "plane" && p.isOwner) ask(p); });
}
