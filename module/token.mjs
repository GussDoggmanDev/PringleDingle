/* What a sheet can change about its tokens: the side they are on, and the picture of a plane. */
import { ID } from "./config.mjs";
export const SIDES = [[1, "Friendly"], [0, "Neutral"], [-1, "Hostile"]];
/** Update the tokens of an actor: its own when the sheet belongs to one token, otherwise all of them, on every scene. make(token) returns the changes. */
async function tokens(actor, make) {
  const opt = { wbFlight: true, animate: false };
  if (actor.isToken) return void (await actor.token.update(make(actor.token), opt));
  for (const s of game.scenes ?? []) { const ups = s.tokens.filter((t) => t.actorId === actor.id && t.isOwner).map((t) => ({ _id: t.id, ...make(t) })); if (ups.length) await s.updateEmbeddedDocuments("Token", ups, opt); }
}
export const sideOf = (actor) => (actor.isToken ? actor.token.disposition : actor.prototypeToken?.disposition ?? 0);
/** Set the side of a pilot, an NPC or a plane. The planes a pilot flies change with him. */
export async function setSide(actor, side) {
  side = Number(side); if (!game.user.isGM || actor.pack || !SIDES.some(([v]) => v === side)) return;
  if (!actor.isToken) await actor.update({ "prototypeToken.disposition": side });
  await tokens(actor, () => ({ disposition: side }));
  if (actor.type !== "pilot") return;
  const flown = new Set(game.actors.filter((a) => a.type === "plane" && a.system.pilot === actor.uuid));
  for (const s of game.scenes ?? []) for (const t of s.tokens) if (!t.actorLink && t.actor?.type === "plane" && t.actor.system.pilot === actor.uuid) flown.add(t.actor);
  for (const p of flown) await setSide(p, side);
}

const artNow = (plane) => (plane.isToken ? plane.token.texture?.src : plane.prototypeToken?.texture?.src) ?? "";
/** Switch a plane between its own token picture and the custom one. The plane keeps pointing the same way on the map, wherever the nose is in the picture. */
export async function setArt(plane, on, src = plane.system.art.src, nose = plane.system.art.nose) {
  const art = plane.system.art, first = on && !art.on; if (on && !src) return;
  const base = first || (!on && !art.base) ? artNow(plane) : art.base, baseNose = first ? plane.system.nose : art.baseNose;
  const pic = on ? src : base, to = on ? Number(nose) : baseNose, turn = plane.system.nose - to;
  await plane.update({ "system.art": { on, src, nose: Number(nose), base, baseNose }, "system.nose": to, ...(plane.isToken ? {} : { "prototypeToken.texture.src": pic }) });
  await tokens(plane, (t) => ({ "texture.src": pic, rotation: ((((t._source?.rotation ?? t.rotation ?? 0) + turn) % 360) + 360) % 360 }));
}
/** Every plane picture that comes with the system. */
async function gallery() {
  const out = new Map();
  for (const e of ["core", "wwii", "jet"]) for (const d of (await game.packs.get(`${ID}.planes-${e}`)?.getDocuments()) ?? []) if (d.type === "plane" && !out.has(d.prototypeToken.texture.src)) out.set(d.prototypeToken.texture.src, d.name.replace(/^Fighter, /, ""));
  return [...out].map(([src, name]) => ({ src, name }));
}
const esc = (t) => foundry.utils.escapeHTML(String(t ?? ""));
/** Pick the custom picture, from the ones here or from any file. */
export async function chooseArt(plane) {
  const art = plane.system.art, list = await gallery(), faces = { 180: "Down", 0: "Up", 90: "Right", 270: "Left" };
  const content = `<div class="wb-roll wb-artpick"><div class="wb-gallery">${list.map((g) => `<label title="${esc(g.name)}"><input type="radio" name="pick" value="${esc(g.src)}" ${art.src === g.src ? "checked" : ""}><img src="${esc(g.src)}" alt="" loading="lazy"><span>${esc(g.name)}</span></label>`).join("")}</div>
    <label class="wb-row"><span>Image file</span><input type="text" name="src" value="${esc(art.src)}" placeholder="Pick one above, or use your own"></label>${game.user.can?.("FILES_BROWSE") ? '<div class="wb-buttons"><button type="button" data-browse><i class="fa-solid fa-folder-open"></i> Browse files</button></div>' : ""}
    <label class="wb-row"><span>In the picture, the nose points</span><select name="nose">${Object.entries(faces).map(([v, l]) => `<option value="${v}" ${Number(v) === art.nose ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>`;
  const r = await foundry.applications.api.DialogV2.wait({
    window: { title: `Token art: ${plane.name}`, icon: "fa-solid fa-image" }, classes: ["warbirds", "wb-dialog"], position: { width: 560 }, content, rejectClose: false,
    render: (ev, d) => {
      const root = d?.element ?? ev?.target?.element; if (!root) return; const q = (s) => root.querySelector(s);
      root.addEventListener("change", (e) => { if (e.target.name === "pick") { q("[name=src]").value = e.target.value; q("[name=nose]").value = "180"; } });
      q("[data-browse]")?.addEventListener("click", () => new foundry.applications.apps.FilePicker.implementation({ type: "imagevideo", current: q("[name=src]").value, callback: (p) => { q("[name=src]").value = p; } }).browse());
    },
    buttons: [{ action: "ok", label: "Use this art", icon: "fa-solid fa-check", default: true, callback: (ev, b) => new foundry.applications.ux.FormDataExtended(b.form).object }, { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", callback: () => null }]
  });
  const src = r && typeof r === "object" ? (r.src || r.pick || "").trim() : ""; if (src) await setArt(plane, true, src, Number(r.nose));
}
