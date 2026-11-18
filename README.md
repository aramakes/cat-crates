# Cat Crates

A cat roams a small 3D town doing quests. Cats love fish, catnip and yarn and hate baths, cucumbers and vacuums:
walk into the good things to cheer her up, bump into the bad ones and she gets grumpy. Open the gift crates to spin the
prize wheel. Happy cats (mood 4 or more) earn double quest coins.

The cat walks freely with physics: she jumps, bumps into walls, and pushes the balls of yarn around. The town is a
grid of one-metre cells, extruded into walls and floors.

Part of the ARA Games collection. Coins go into the shared player profile (`kit/profile.ts`, `schemas/profile.ts`,
copied from the ARA Games hub: same origin, same IndexedDB record).

## Run

    npm install
    npm run dev        # or: npm run check && npm run build

Controls: arrow keys or WASD to walk and space to jump on a computer (Enter claims a prize); the analog stick and the
Jump button on a phone or tablet. A gold arrow by the cat and a beacon over the target lead to the nearest thing an
active quest wants, following the walking route round walls (`guide()` in `src/game.ts`). Sounds are synthesised
with Web Audio (`src/sfx.ts`, no sound files) and can be muted from the HUD.

Stack: Three.js for the 3D view (`src/scene.ts`), cannon-es for the physics (`src/physics.ts`), and plain rules for
the quests, mood and pickups (`src/game.ts`). The rules and physics have no DOM, so the tests run them directly.

## Content

`content/cat.json` holds the items, quests, prizes, the town map and the world settings (wall height in metres). Items
with `"rolls": true` are balls the cat can push around (yarn). `schemas/content.ts` checks it (the game refuses to
start on bad content; content version 2). Checks include: map rows the same width, one start tile, at least two
crates, every item and place reachable from the start, quest goals that exist on the map, wheel weights, and a sensible
wall height.

The content is seed content written for the first build. Replace or extend it by generating candidates with the local
model and merging only what passes `contentErrors`, as the ARA Games hub does for its taglines.

## Notes

- Origin: the idea is from the owner's notebook (idea 7). See the ARA Games hub card in `public/games.json`.
- Deploy: `.github/workflows/pages.yml` builds and publishes to GitHub Pages at `/cat-crates/`.
