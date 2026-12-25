# Pfeffer

Multiplayer Pfeffer (single deck, six cards) in the browser. Players join with a four-letter room code, and bots fill empty seats.

## Put it on Netlify

In Netlify, choose **Add new project**, import this repository, and deploy. `netlify.toml` has the settings, so leave the build command blank. Netlify redeploys whenever you push to GitHub.

## Try it on your computer

Needs Node 20 or later. Run `npm install`, then `npm run dev`, and open http://localhost:8888. Run the tests with `npm test`.

## Play offline

Choose **Play with bots** on the home page. The game runs and saves on your device. Open the site once with a connection first; after that it opens without one, and you can add it to your home screen.

## House rules

- Each player bids once, starting left of the dealer. The lowest bid is 4, and each bid must beat the last one. If all pass, the dealer must bid at least 4.
- Pfeffer beats a plain 6: all six tricks, alone, while partner sits out.
- The winning bidder names trump (or no trump). The player left of the dealer leads first, whoever won the bid. If they're sitting out for a Pfeffer, the next player leads.
- Making a bid scores one point per trick taken. Making Pfeffer scores 10 or 12, chosen by the host. Missing any bid, Pfeffer included, loses 5. The other team scores its tricks, or loses 5 if it takes none.
- Games go to 21, 32 or 42. If both teams get there on the same hand, the bidders win.

Points and winning scores are in `RULES` at the top of `public/engine.js`. If you change them, update the rules text in `public/index.html` too.

## Dropped players

Refreshing or reopening the link returns you to your seat. After about 45 seconds away, a bot plays for you until you're back. After 90 seconds, someone new can take the seat if the table is otherwise full. If everyone leaves, the game waits, and you can pick it up later.

## Code

- `public/`: the website, with no build step
- `netlify/functions/game.js`: the server, which saves each table in Netlify Blobs
- `public/room.js`: seats, hosting, and bot timing
- `public/engine.js`: rules and scoring
- `public/bot.js`: computer players, which see only what a person in that seat would
- `public/solo.js`: runs a table in the browser, for playing without a connection
- `public/sw.js`: keeps a copy of the site on the device. Add any new file in `public/` to its list

Nothing runs between requests. Each browser checks in about once a second, and less often when the table is quiet. Those check-ins also move the bots along. Finished tables stay in Blobs until you delete them.

The title font is Alfa Slab One (SIL Open Font License, `public/slab-LICENSE.txt`).
