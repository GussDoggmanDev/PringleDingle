export const ID = "warbirds";
export const path = (p) => `systems/${ID}/${p}`;
export const tpl = (n) => path(`templates/${n}.hbs`);

/** Ground skills: label, stats that can be used (first = default), icon. */
export const SKILLS = {
  academics: ["Academics", ["mind"], "fa-graduation-cap"],
  athletics: ["Athletics", ["body"], "fa-person-running"],
  awareness: ["Awareness", ["mind", "spirit"], "fa-eye"],
  barter: ["Barter", ["mind"], "fa-coins"],
  closeCombat: ["Close Combat", ["body"], "fa-hand-fist"],
  command: ["Command", ["mind", "spirit"], "fa-star"],
  craft: ["Craft", ["mind", "body", "spirit"], "fa-hammer"],
  etiquette: ["Etiquette", ["spirit"], "fa-champagne-glasses"],
  interrogation: ["Interrogation", ["spirit"], "fa-comments"],
  investigation: ["Investigation", ["mind", "spirit"], "fa-magnifying-glass"],
  languages: ["Languages", ["mind"], "fa-language"],
  larceny: ["Larceny", ["mind", "body", "spirit"], "fa-mask"],
  madScience: ["Mad Science", ["mind"], "fa-flask"],
  mechanics: ["Mechanics", ["mind"], "fa-gear"],
  medicine: ["Medicine", ["mind"], "fa-suitcase-medical"],
  perform: ["Perform", ["spirit"], "fa-music"],
  persuade: ["Persuade", ["spirit", "mind", "body"], "fa-bullhorn"],
  publicity: ["Publicity", ["spirit"], "fa-camera"],
  ride: ["Ride", ["body", "spirit"], "fa-horse"],
  sail: ["Sail (Airship)", ["mind", "spirit"], "fa-dharmachakra"],
  shooting: ["Shooting", ["body"], "fa-gun"],
  stealth: ["Stealth", ["body", "spirit"], "fa-user-secret"],
  survival: ["Survival", ["mind"], "fa-campground"]
};
export const FLIGHT = {
  piloting: ["Piloting", ["sa"], "fa-plane"],
  strafing: ["Strafing", ["sa"], "fa-plane-arrival"],
  gunnery: ["Gunnery", ["sa"], "fa-crosshairs"],
  ordinance: ["Ordinance", ["sa"], "fa-bomb"],
  electronicWarfare: ["Electronic Warfare", ["sa"], "fa-satellite-dish"]
};
export const STATS = { body: "Body", mind: "Mind", spirit: "Spirit" };
/** Skills that may use Fame (or Rank) as a bonus. */
export const FAME_SKILLS = ["command", "etiquette", "perform", "persuade", "publicity", "interrogation"];
export const SKILL_RANKS = ["Unskilled", "Trained", "Skilled", "Experienced", "Expert", "Master", "Grand Master"];
export const FAME_RANKS = ["Nobody", "Hopeful", "Up and Comer", "Minor Celebrity", "Famous", "V.I.P.", "Superstar"];

export const OCCUPATIONS = {
  rural: ["Rural", { craft: 1, ride: 1 }],
  wilderness: ["Wilderness", { survival: 1, awareness: 1 }],
  industrial: ["Industrial", { mechanics: 2 }],
  journalist: ["Journalist", { investigation: 1, craft: 1 }],
  entertainer: ["Entertainer", { perform: 1, etiquette: 1 }],
  urban: ["Urban", { barter: 1, etiquette: 1 }],
  security: ["Security", { athletics: 1, shooting: 1 }],
  criminal: ["Criminal", { larceny: 1, stealth: 1 }],
  academic: ["Academic", { academics: 2 }],
  labourer: ["Labourer", { athletics: 1, closeCombat: 1 }],
  medical: ["Medical", { medicine: 1, academics: 1 }]
};

export const EXPANSIONS = { core: "CORE", wwii: "WWII", jet: "JET" };
export const DIFFICULTIES = { 2: "Routine", 4: "Easy", 6: "Moderate", 8: "Tough", 10: "Very tough", 12: "Near impossible", 14: "Epic" };
export const DEFENCES = {
  break: "Break", escape: "Escape", shoot: "Shoot", stunt: "Stunt (rolled)", drag: "Drag (Escape + 2)", ambush: "Ambushed / unaware"
};
export const PLANE_CLASSES = { fighter: "Fighter", courier: "Courier / bomber (uses Threat)" };
export const ARMAMENT = { gun: "Gun", turret: "Turret gun", ordinance: "Ordinance", missile: "Missile" };
export const TRAIT_CATS = {
  gunnery: "Gunnery", ordinance: "Ordinance", dogfighting: "Dogfighting", strafing: "Strafing", general: "General", courier: "Courier"
};
export const VEHICLES = { airship: "Airship", zeppelin: "Zeppelin", ship: "Naval ship", train: "Train car", tank: "Tank / APC", fort: "Structure" };
export const WEAPON_SKILLS = { shooting: "Shooting", closeCombat: "Close Combat" };

/** Numeric trait modifiers. `structural` ones are ignored on items flagged "already in the stat line". */
export const MODS = {
  performance: ["Performance", true], armour: ["Armour", true], structure: ["Structure", true], dr: ["Damage Resistance", true],
  hardpoints: ["Hard points", true], threat: ["Threat", true],
  dogfighting: ["Dogfighting", false], disengage: ["Disengage", false], strafing: ["Strafing", false],
  gunnery: ["Gunnery", false], ordinance: ["Ordinance", false], stunt: ["Stunt", false],
  break: ["Break Defence", false], escape: ["Escape Defence", false], shoot: ["Shoot Defence", false],
  shootStrafe: ["Shoot Defence while strafing", false], armourFront: ["Armour strafing / head to head", false],
  awareness: ["Awareness in the air", false], gunDamage: ["Gun damage", false], range: ["Range %", false]
};

export const EFFECT_TABLES = {
  incendiary: {
    label: "Incendiary",
    low: "<b>Smoke.</b> The target takes −1 to Dogfighting or Threat and to all attacks next round.",
    high: "<b>Serious fire.</b> Aircraft: disengage and dive for one round, or take 2 Structure with no Resist. Surface target: 1 Structure to the main part now, then 1 per round for two rounds unless it cuts Threat by 2 for a round."
  },
  piercing: {
    label: "Armour-piercing",
    low: "<b>Damaged weapon.</b> The target’s Gunnery damage drops by 1. This is cumulative.",
    high: "<b>Operator hit.</b> The pilot or gunner is Down but Not Out, with that penalty. A second hit puts them Out of the Fight. Airship bridge: −1 Defence for one round, or for the whole combat after two hits."
  }
};

/** Standard penalty track: 0 -1 -1 -2 -2 -3 ... */
export const STANDARD_TRACK = [0, -1, -1, -2, -2, -3, -3, -3, -3, -3, -3, -3];
export function parseTrack(text, length, dr = 0) {
  const own = String(text ?? "").replace(/[−–]/g, "-").match(/-?\d+/g)?.map(Number) ?? [];
  if (own.length) return own;
  return Array.from({ length }, (_, i) => (i < dr ? 0 : STANDARD_TRACK[Math.min(i - dr, STANDARD_TRACK.length - 1)]));
}
/** Extend a printed track for added Structure (new boxes at the end) and Damage Resistance (0s in front). */
export function growTrack(track, structure = 0, dr = 0) {
  const t = [...track];
  for (let i = 0; i < structure; i++) {
    const last = t.at(-1) ?? 0;
    const run = t.filter((v) => v === last).length;
    t.push(last <= -3 ? -3 : last === 0 ? -1 : run >= 2 ? last - 1 : last);
  }
  for (let i = 0; i > structure && t.length > 1; i--) t.pop();
  for (let i = 0; i < dr; i++) { t.unshift(0); t.pop(); }
  return t;
}
export const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "+0");
export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
