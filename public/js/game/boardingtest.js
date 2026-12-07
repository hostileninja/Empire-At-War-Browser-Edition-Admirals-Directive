// TESTING ONLY: a Star Destroyer with boarding craft in the Empire's instant battle list, so boarding can be tried
// without playing a campaign up to it. Remove this file and its one line in instantmenu.js when no longer wanted.
import { db } from '../gamedata.js';
import { designStats, designTypeName, registerDesign, hullHangar } from './shipdesign.js';
import { shipClass, spacePop } from './campaignbattle.js';

const WINGS = 3;

function boardingDestroyer() {
  const hull = db.type('Star_Destroyer'),
    stock = hull && hullHangar(hull)?.stock;
  if (!stock) return null;
  // the wings take the place of reserve squadrons
  let need = WINGS;
  const hangar = stock.map(e => {
    const cut = Math.min(need, e.reserve);
    need -= cut;
    return { ...e, reserve: e.reserve - cut };
  });
  const design = { id: 'BOARDTEST', owner: 'Empire', hull: hull.name, name: 'TEST: Boarding Star Destroyer', slots: {}, mounts: [], hangar, boarding: WINGS };
  return db.type(designTypeName(design)) || (designStats(design).valid ? registerDesign(design) : null);
}

export function withBoardingTest(faction, roster) {
  if (String(faction).toUpperCase() !== 'EMPIRE') return roster;
  const type = boardingDestroyer();
  if (!type) return roster;
  const row = {
    type,
    name: type.name,
    label: 'TEST: Boarding Star Destroyer',
    cost: type.num('Build_Cost_Credits', 0),
    pop: spacePop(type),
    cls: shipClass(type),
    hero: false,
    icon: type.str('Icon_Name')
  };
  return [row, ...roster];
}
