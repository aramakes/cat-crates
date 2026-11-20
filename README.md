# Cat Crates

A cat roams a 3D town doing quests. Cats love fish, catnip and yarn and hate baths, cucumbers and vacuums:
walk into the good things to cheer her up, bump into the bad ones and she gets grumpy. Open the gift crates to spin the
prize wheel. Happy cats (mood 4 or more) earn double quest coins.

The cat walks freely with physics: she jumps, bumps into walls, and pushes the balls of yarn around. The town is a
neighbourhood of streets, terraced houses and a park, one map cell per metre, extruded into walls and floors. It is
164 m by 93 m.

Part of the ARA Games collection. Coins go into the shared player profile (`kit/profile.ts`, `schemas/profile.ts`,
copied from the ARA Games hub: same origin, same IndexedDB record).

## Run

    npm install
    npm run dev        # or: npm run check && npm run build

Controls: arrow keys or WASD to walk and space to jump on a computer (Enter claims a prize); the analog stick and the
Jump button on a phone or tablet. Press V, or the view button in the HUD, to switch between the third-person view
(behind and above her, the default) and the first-person view (her eyes). In first person, left and right turn her and
up and down walk her forward or back. Open the game at `?view=first` to start in first person.

A gold arrow by the cat and a beacon over the target lead to the nearest thing an active quest wants, following the
walking route round walls (`guide()` in `src/game.ts`). Sounds are synthesised with Web Audio (`src/sfx.ts`, no sound
files) and can be muted from the HUD.

Stack: Three.js for the 3D view (`src/scene.ts`), cannon-es for the physics (`src/physics.ts`), and plain rules for
the quests, mood and pickups (`src/game.ts`). The rules and physics have no DOM, so the tests run them directly.

## The town and its measurements

The layout is built by `tools/build-town.ts`, which writes the map into `content/cat.json`. Run it with
`node tools/build-town.ts` (Node 23.6 or later; on 22.6 to 23.5 add `--experimental-strip-types`). The items, crates and sunny spots are placed with a fixed seed, so the
same run always gives the same town, and the result must pass `contentErrors` before it is written.

The real-world figures behind the town, with the game's departures from them:

- **Cat.** An adult domestic cat is about 46 cm from head to base of tail and 23-25 cm tall at the shoulder
  ([Wikipedia: Cat](https://en.wikipedia.org/wiki/Cat)). The cat is a ball of radius 0.2 m, about 0.47 m long.
- **Streets.** A residential carriageway of about 6.7 m (a US suburban cartway of 22 ft), with lanes of 3.0-3.3 m, and
  footpaths of at least 1.8 m (6 ft) ([Minneapolis urban neighbourhood standard](https://sdg.minneapolismn.gov/application/files/4116/1256/8070/2.3_Urban_Neighborhood.pdf)).
  The town uses 2 m footpaths and a 7 m road, 11 m kerb to kerb.
- **Blocks. Departure.** Residential blocks are 120-240 m long in
  [Victoria's urban design guidance](https://www.planning.vic.gov.au/guides-and-resources/guides/urban-design-guidelines-for-victoria/urban-structure/urban-structure-principles).
  The town uses 40 m by 30 m blocks so the cat can cross the town in under a minute. Blocks of 120 m would make the map
  about 400 m wide.
- **Houses.** Terraced houses with a 5 m frontage (a UK speculative-builder example lists 4.5 m), 9 m deep, with a 3 m
  front garden and a 1 m side passage after every second house. The depth and garden are estimates.
- **Walls. Estimate.** 3 m high (a single storey and roof). The sourced figure, 2.3 m, is the National Space Standard
  minimum ceiling for habitable rooms ([gov.uk](https://www.gov.uk/government/publications/technical-housing-standards-nationally-described-space-standard/technical-housing-standards-nationally-described-space-standard)),
  which does not set the height of a wall.
- **Eyes. Estimate.** First-person eyes are 0.37 m above the ground, a little higher than a real cat's (about 0.25 m),
  because the model is a little larger than life.
- **Walk and jump. Departure.** The cat walks at 3.2 m/s, which is brisk for a real cat (about 1 m/s walking), and jumps
  about 1.2 m high. Both are kept for play.
- **Yarn.** A toy ball of radius 0.1 m, a little larger than a real one so the camera can see it.

## Content

`content/cat.json` holds the items, quests, prizes, the town map and the world settings (wall height in metres). Items
with `"rolls": true` are balls the cat can push around (yarn). `schemas/content.ts` checks it (the game refuses to
start on bad content; content version 2). Checks include: map rows the same width, one start tile, at least two
crates, every item and place reachable from the start, quest goals that exist on the map, wheel weights, and a sensible
wall height.

Map characters: `#` solid (houses, the town edge), `=` pavement, `_` road, `.` grass, `c` crate, `w` sunny spot,
`@` start, and the item glyphs.

The quest and item text is seed content. Replace or extend it by generating candidates with the local model and
merging only what passes `contentErrors`, as the ARA Games hub does for its taglines.

## Notes

- Origin: the idea is from the owner's notebook (idea 7). See the ARA Games hub card in `public/games.json`.
- Deploy: `.github/workflows/pages.yml` builds and publishes to GitHub Pages at `/cat-crates/`.
