import { ID, tpl, path, EXPANSIONS, signed, clamp } from "./config.mjs";
import * as models from "./data.mjs";
import { WarbirdsActor, WarbirdsItem, WarbirdsCombat, WarbirdsCombatant, WarbirdsTokenDocument } from "./documents.mjs";
import * as sheets from "./sheets.mjs";
import * as dice from "./dice.mjs";
import { createPilot, creationSettings } from "./creator.mjs";
import { registerEffects } from "./effects.mjs";
import { registerReticle } from "./reticle.mjs";
import { registerBail } from "./bail.mjs";
import { registerWrecks, wreckSocket } from "./wreck.mjs";
import { boardSettings, fullAmmo } from "./board.mjs";
import { crewOf, enemyPilots, isTemplateUuid, seat } from "./crew.mjs";
import { registerFlight, flightSettings, reach, lowest, setHeights } from "./flight.mjs";
import { registerLog } from "./log.mjs";
import { registerBoards, boardSocket } from "./boards.mjs";
const { DialogV2 } = foundry.applications.api;

const applyTheme = (on) => document.body.classList.toggle("warbirds-ui", !!on);

Hooks.once("init", () => {
  const reg = (k, name, hint, scope, def, extra = {}) => game.settings.register(ID, k, { name, hint, scope, config: true, type: Boolean, default: def, ...extra });
  reg("uiTheme", "Warbirds interface theme", "Riveted metal, parchment and stencil lettering for the whole Foundry interface. Each player can turn it off for themselves; the sheets keep their own look either way.", "client", true, { onChange: applyTheme });
  reg("useRank", "Use military Rank instead of Fame", "World War II and Jet Age sourcebook rule. Sheets show Rank, and social rolls use it.", "world", false, { requiresReload: true });
  reg("rerollDogfight", "Re-roll Dogfighting every round", "In combat, a plane’s initiative is its Dogfighting roll. This clears it at the start of each round so pilots roll again.", "world", true);
  reg("toggleCombat", "Toggle Combat State starts and ends combat", "The button on a right-clicked token begins the combat at once when it adds the first combatants, and ends it when it takes a whole side out.", "world", true);
  reg("optionalRules", "Show optional rules", "Shows the Mad Science skill on pilot sheets.", "world", false, { requiresReload: true });
  creationSettings(); flightSettings(); registerEffects(); registerReticle(); registerWrecks(); boardSettings(() => { for (const x of [...game.actors, ...(canvas?.scene?.tokens ?? []).map((t) => t.actor)]) if (x?.type === "plane") { x.reset(); if (x.sheet?.rendered) x.sheet.render(); } });
  applyTheme(game.settings.get(ID, "uiTheme"));

  Object.assign(CONFIG.Actor.dataModels, { pilot: models.PilotData, plane: models.PlaneData, npc: models.NpcData, vehicle: models.VehicleData });
  Object.assign(CONFIG.Item.dataModels, { armament: models.ArmamentData, trait: models.TraitData, subsystem: models.SubsystemData, weapon: models.WeaponData, armour: models.ArmourData, gear: models.GearData, feature: models.FeatureData });
  CONFIG.Actor.documentClass = WarbirdsActor; CONFIG.Item.documentClass = WarbirdsItem;
  CONFIG.Combat.documentClass = WarbirdsCombat; CONFIG.Combatant.documentClass = WarbirdsCombatant;
  CONFIG.Token.documentClass = WarbirdsTokenDocument;
  CONFIG.Combat.initiative = { formula: "1d6", decimals: 2 };
  CONFIG.Actor.trackableAttributes = {
    pilot: { bar: ["health", "reserve"], value: ["fame", "defence"] }, npc: { bar: ["health"], value: ["defence"] },
    plane: { bar: ["structure"], value: ["hold"] }, vehicle: { bar: ["structure"], value: ["threat"] }
  };
  CONFIG.Actor.typeIcons = { ...CONFIG.Actor.typeIcons, pilot: "fa-solid fa-user-astronaut", plane: "fa-solid fa-plane", npc: "fa-solid fa-user", vehicle: "fa-solid fa-ship" };
  CONFIG.Item.typeIcons = { ...CONFIG.Item.typeIcons, armament: "fa-solid fa-crosshairs", trait: "fa-solid fa-gears", subsystem: "fa-solid fa-cubes", weapon: "fa-solid fa-gun", armour: "fa-solid fa-vest", gear: "fa-solid fa-toolbox", feature: "fa-solid fa-star" };

  const cfg = foundry.applications.apps.DocumentSheetConfig, on = (doc, cls, types, label) => cfg.registerSheet(doc, ID, cls, { types, makeDefault: true, label });
  on(Actor, sheets.PilotSheet, ["pilot"], "Warbirds Pilot"); on(Actor, sheets.PlaneSheet, ["plane"], "Warbirds Plane");
  on(Actor, sheets.NpcSheet, ["npc"], "Warbirds NPC"); on(Actor, sheets.VehicleSheet, ["vehicle"], "Warbirds Vehicle");
  on(Item, sheets.WarbirdsItemSheet, undefined, "Warbirds Item");

  Handlebars.registerHelper({ wbFull: (i) => fullAmmo(i), wbReach: (i) => { const n = reach(i); return n ? ` · Reach ${n}` : ""; }, wbSigned: (n) => signed(Number(n) || 0), wbNum: (n) => Number.isFinite(n) && n > 0, wbTabs: (...a) => a.slice(0, -1).map((t) => { const [k, l] = t.split(":"); return { k, l }; }), wbTrack: (v) => (v === 0 ? "0" : signed(v)) });
  foundry.applications.handlebars.loadTemplates({ ...Object.fromEntries(["track", "parts", "carried", "notes", "log"].map((n) => [`wb.${n}`, tpl(`partials/${n}`)])), ...Object.fromEntries(["roll-dialog", "card", "item-card", "create"].map((n) => [tpl(n), tpl(n)])) });
  game.warbirds = { dice, createPilot, createPlane, deployAirship };
  registerLog(); registerBoards(); registerFlight();
});

Hooks.once("ready", () => {
  dice.registerSocket(); boardSocket(); registerBail(); wreckSocket();
  // Planes read their pilot, which may load after them.
  for (const a of game.actors) if (a.type === "plane" && a.system.pilot) a.reset();
  refreshPlanes(null);
});

/** Recalculate planes flown by a pilot and redraw their open sheets. */
function refreshPlanes(pilot) {
  const tokens = canvas?.scene ? canvas.scene.tokens.filter((t) => !t.actorLink && t.actor?.type === "plane").map((t) => t.actor) : [];
  for (const a of [...game.actors, ...tokens]) {
    if (a.type !== "plane" || !a.system.pilot || (pilot && a.system.pilot !== pilot.uuid)) continue;
    a.reset(); if (a.sheet?.rendered) a.sheet.render();
  }
}
Hooks.on("updateActor", (a) => { if (a.type === "pilot") refreshPlanes(a); if (a.type === "plane") for (const p of game.actors) if (p.type === "pilot" && p.sheet?.rendered) p.sheet.render(); });
Hooks.on("deleteActor", (a) => { if (a.type === "pilot") refreshPlanes(a); });
// Parts fitted to or taken off a plane change the stamps in its pilot's hangar.
for (const h of ["createItem", "updateItem", "deleteItem"]) Hooks.on(h, (i) => {
  const plane = i.parent; if (plane?.type !== "plane") return;
  for (const p of game.actors) if (p.type === "pilot" && p.sheet?.rendered && (plane.system.pilot === p.uuid || i.getFlag(ID, "hangar")?.pilot === p.uuid)) p.sheet.render();
});
Hooks.on("canvasReady", () => refreshPlanes(null));

/* ------------------------------------------------ Actors tab buttons */
Hooks.on("renderActorDirectory", (app, html) => {
  const el = html instanceof HTMLElement ? html : html[0];
  if (!game.user.can("ACTOR_CREATE") || app.collection?.metadata || el.querySelector(".wb-create")) return;
  const row = document.createElement("div"); row.className = "wb-create";
  row.innerHTML = `<button type="button" data-make="pilot"><i class="fa-solid fa-user-astronaut"></i><span>Create Pilot</span></button><button type="button" data-make="plane"><i class="fa-solid fa-plane"></i><span>Create Plane</span></button>${game.user.isGM ? `<button type="button" data-make="airship"><i class="fa-solid fa-parachute-box"></i><span>Deploy Zeppelin</span></button><button type="button" data-make="ship"><i class="fa-solid fa-ship"></i><span>Deploy Ship</span></button>` : ""}`;
  row.addEventListener("click", (ev) => { const b = ev.target.closest("[data-make]"); if (b) ({ pilot: createPilot, plane: createPlane, airship: deployAirship, ship: () => deployAirship("ship") })[b.dataset.make](); });
  const head = el.querySelector(".directory-header"); const actions = head?.querySelector(".header-actions, .action-buttons");
  if (actions) actions.after(row); else (head ?? el).prepend(row);
});
const formOf = (btn) => new foundry.applications.ux.FormDataExtended(btn.form).object;
async function dialog(title, icon, data) {
  const content = await foundry.applications.handlebars.renderTemplate(tpl("create"), data);
  return DialogV2.wait({ window: { title, icon }, classes: ["warbirds", "wb-dialog"], position: { width: 440 }, content, rejectClose: false,
    buttons: [{ action: "ok", label: "Create", icon: "fa-solid fa-check", default: true, callback: (ev, b) => formOf(b) }, { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark", callback: () => null }] })
    .then((r) => (r && typeof r === "object" ? r : null));
}
async function createPlane() {
  const groups = [];
  for (const e of Object.keys(EXPANSIONS)) {
    const pack = game.packs.get(`${ID}.planes-${e}`); if (!pack) continue;
    const idx = await pack.getIndex();
    groups.push({ label: EXPANSIONS[e], list: idx.contents.map((x) => ({ k: `${pack.collection}|${x._id}`, l: x.name })).sort((a, b) => a.l.localeCompare(b.l, undefined, { numeric: true })) });
  }
  const pilots = game.actors.filter((a) => a.type === "pilot" && a.isOwner).map((a) => ({ k: a.uuid, l: a.name }));
  const foes = game.user.isGM ? await enemyPilots() : [];
  const r = await dialog("Create Plane", "fa-solid fa-plane", { plane: true, groups, pilots, enemies: foes.map((d) => ({ k: `enemy|${d.id}`, l: d.name })) });
  if (!r) return;
  const [packId, id] = (r.model ?? "").split("|"), src = id ? await game.packs.get(packId)?.getDocument(id) : null;
  const data = src ? game.actors.fromCompendium(src) : { type: "plane", name: "New Plane" };
  if (r.name?.trim()) { data.name = r.name.trim(); if (data.prototypeToken) data.prototypeToken.name = data.name; }
  data.system ??= {}; const foe = r.pilot?.startsWith("enemy|") ? foes.find((d) => d.id === r.pilot.slice(6)) : null;
  if (foe) { data.system.crew = crewOf(foe); data.prototypeToken = { ...data.prototypeToken, disposition: -1 }; } else if (r.pilot) data.system.pilot = r.pilot;
  const a = await getDocumentClass("Actor").create(data); if (a?.system.pilot) await a.manned(); a?.sheet.render({ force: true });
  return a;
}

/** A zeppelin or a ship from the compendiums, as an enemy unless told otherwise, laid in the middle of the GM's view. */
async function deployAirship(kind = "zeppelin") {
  const docs = []; for (const p of ["vehicles", "vehicles-wwii"]) docs.push(...((await game.packs.get(`${ID}.${p}`)?.getDocuments()) ?? []).filter((d) => d.system.kind === kind));
  if (!docs.length) return void ui.notifications.warn("Nothing of that kind was found in the compendiums.");
  const wide = (d) => d.prototypeToken?.width ?? 8, scene = canvas?.ready ? canvas.scene : null, ship = kind === "ship";
  const groups = ["core", "wwii", "jet"].map((e) => ({ label: EXPANSIONS[e], list: docs.filter((d) => d.system.expansion === e).sort((a, b) => wide(a) - wide(b)).map((d) => ({ k: d.id, l: `${d.name} (${wide(d)}×${wide(d)})` })) })).filter((g) => g.list.length);
  const r = await dialog(ship ? "Deploy Ship" : "Deploy Zeppelin", ship ? "fa-solid fa-ship" : "fa-solid fa-parachute-box", { airship: true, scene: !!scene, groups });
  if (!r) return;
  const src = docs.find((d) => d.id === r.model); if (!src) return;
  const data = game.actors.fromCompendium(src); if (r.name?.trim()) data.name = r.name.trim();
  data.prototypeToken = { ...data.prototypeToken, name: data.name, disposition: Number(r.side) };
  const a = await getDocumentClass("Actor").create(data); if (!a) return;
  if (r.place && scene) {
    const s = scene.grid.size, d = scene.dimensions, n = wide(src), c = canvas.stage.pivot;
    const spot = (mid, from, size) => from + Math.round(clamp(mid - (n * s) / 2 - from, 0, Math.max(0, size - n * s)) / s) * s;
    const t = await a.getTokenDocument({ x: spot(c.x, d.sceneX, d.sceneWidth), y: spot(c.y, d.sceneY, d.sceneHeight) });
    await scene.createEmbeddedDocuments("Token", [t.toObject()]);
  } else a.sheet.render({ force: true });
  return a;
}

/* ------------------------------------------------ Drop a part onto a plane token */
Hooks.on("dropCanvasData", (cv, data) => {
  // An enemy pilot dropped on a plane flies it. If that plane is one of several selected, it flies them all.
  if (data.type === "Actor" && isTemplateUuid(data.uuid)) {
    const on = cv.tokens.placeables.filter((t) => t.actor?.type === "plane" && t.bounds.contains(data.x, data.y)).at(-1);
    if (!on) { ui.notifications.warn("Drop the enemy pilot on a plane, or on its sheet."); return false; }
    const picked = cv.tokens.controlled ?? []; foundry.utils.fromUuid(data.uuid).then((d) => d && seat((picked.includes(on) ? picked : [on]).map((t) => t.actor), d));
    return false;
  }
  if (data.type !== "Item" || !data.uuid) return;
  const hit = cv.tokens.placeables.filter((t) => t.actor?.type === "plane" && t.bounds.contains(data.x, data.y)).at(-1);
  if (!hit) return;
  if (!hit.actor.isOwner) { ui.notifications.warn(`You do not own ${hit.name}.`); return false; }
  foundry.utils.fromUuid(data.uuid).then((i) => (["armament", "trait", "gear", "weapon", "armour"].includes(i?.type) ? hit.actor.receivePart(i) : ui.notifications.warn(`${i?.name ?? "That"} is not a plane part.`)));
  return false;
});

/* ------------------------------------------------ Chat and combat tracker */
Hooks.on("renderChatMessageHTML", dice.onRenderMessage);
Hooks.on("renderCombatTracker", (app, html) => {
  const el = html instanceof HTMLElement ? html : html[0], c = app.viewed ?? game.combat;
  el.querySelector(".wb-ground-row")?.remove();
  if (!c || !c.combatants.some((x) => x.actor?.type === "plane")) return;
  const row = document.createElement("label"); row.className = "wb-ground-row";
  row.innerHTML = `<span><i class="fa-solid fa-mountain"></i> Rounds to the ground</span><input type="number" min="0" max="10" placeholder="—" ${game.user.isGM ? "" : "disabled"}>`;
  const i = row.querySelector("input"); i.value = lowest(c) ?? "";
  i.title = "The lowest plane. Typing a number puts every plane at that altitude.";
  i.addEventListener("change", async () => {
    if (i.value === "") return c.unsetFlag(ID, "ground");
    const n = Math.max(0, Math.min(10, Number(i.value))); if (c.groundRounds === null) await c.setFlag(ID, "ground", n); await setHeights(c, () => n);
  });
  (el.querySelector(".combat-tracker-header") ?? el).append(row);
});
