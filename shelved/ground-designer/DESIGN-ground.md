## Ground designer (companies)

`grounddesign.js`, with UI in the same window. Ground companies are listed under **Ground units**. A ground design is
`{ kind: 'ground', base: company, members: [{ unit, count, weapon?, systems?, abilities? }], squadSize? }` and
goes through the same registry, saves, retire/delete and in-use check (including planet garrisons) as ship designs.

- **Composition:** up to 3 unit types and counts, from the units of companies the player can field now (research and
  mod gating apply). Same class only: infantry, vehicle or air. At most 1.5× the stock company's unit count.
- **Squad size:** infantry only, `Max_Squad_Size` 1–12, which is how land battles group the members.
- **Per unit type:** a weapon from another unit of the class (the unit's own `Projectile_Types`, pulses, delay,
  recharge and range), armor (±15% `Tactical_Health`), speed (±10% `Max_Speed`), shields (±15% where the unit has
  them), and abilities, max 2. Only **model-independent** kinds can move between units: infantry spread out,
  thermal detonator, stim pack, sprint, mines, stealth, sensor ping; vehicles hunt, power to weapons, missile shield,
  point defense, barrage, self-destruct. AT-AT troop deploy, tow cables, jet packs and hero powers stay with their
  units. Changed units become variants `…_Mn` (marked as designs, so buffs, locks and ability targets treat them as
  their unit), with `AI_Combat_Power` scaled.
- **Price:** the company price scales with the members' total value. A unit's value = price ÷ member count of the
  cheapest company it comes from, ×(1 ± 12% per system level) × weapon DPS ratio × (1 ± 15% per ability). Build
  time scales the same way.
- **Population:** each unit carries its home company's population ÷ member count, summed and rounded up, never below
  stock. 18 stormtroopers = 1. Adding one Dark Trooper (from a 3-man, 1-pop company) makes 2.
- Land battles run on the page's thread, so no hand-off to a worker is needed. Verified in a headless lockstep land
  battle (`tools/test-grounddesign-battle.mjs`): 12 armored stormtroopers arrive in 3 squads of 4 with the swapped
  weapon and the added ability.
