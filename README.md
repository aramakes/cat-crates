# Cat Crates

A cat roams a little town doing quests. Cats love fish, catnip and yarn and hate baths, cucumbers and vacuums:
pick up the good things to cheer her up, step on the bad ones and she gets grumpy. Open the gift crates to spin the
prize wheel. Happy cats (mood 4 or more) earn double quest coins.

Part of the ARA Games collection. Coins go into the shared player profile (`kit/profile.ts`, `schemas/profile.ts`,
copied from the ARA Games hub: same origin, same IndexedDB record).

## Run

    npm install
    npm run dev        # or: npm run check && npm run build

Controls: arrow keys or WASD on a computer; the on-screen pad on a phone or tablet.

## Content

`content/cat.json` holds the items, quests, prizes and the town map. `schemas/content.ts` checks it (the game refuses
to start on bad content). Checks include: map rows the same width, one start tile, at least two crates, every item and
place reachable from the start, quest goals that exist on the map, and wheel weights.

The content is seed content written for the first build. Replace or extend it by generating candidates with the local
model and merging only what passes `contentErrors`, as the ARA Games hub does for its taglines.

## Notes

- Origin: the idea is from the owner's notebook (idea 7). See the ARA Games hub card in `public/games.json`.
- Deploy: `.github/workflows/pages.yml` builds and publishes to GitHub Pages at `/cat-crates/`.
