// The route planner's side of wrecks (wreck.js). It has no imports on purpose: pathcore.js loads in the route threads,
// and pulling the battle in from there makes an import loop that stops them starting.
//
// The circles a ship should route around: not for fighters, and not one it is already inside, so a ship caught by a
// new wreck can always leave. A destination on a hulk is moved beside it like any other blocked spot.
export function wreckObstacles(circles, u, reach) {
  if (!circles?.length || u.isSquad || u.isFighter) return [];
  return circles.filter(c => {
    const near = (c.r + reach) ** 2;
    return (u.x - c.x) ** 2 + (u.y - c.y) ** 2 >= near;
  });
}
