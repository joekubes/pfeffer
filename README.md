# Pfeffer

Multiplayer Pfeffer (single deck, six cards) in the browser. Players join with a four-letter room code, and bots fill empty seats.

## Put it on Cloudflare

In the Cloudflare dashboard, open **Workers & Pages**, create an application, and import this repository. Name it `pfeffer`, leave the build command blank, and keep `npx wrangler deploy` as the deploy command. Cloudflare redeploys whenever you push to `main`. It works on the free plan.

Or from this folder: `npm install`, then `npx wrangler login` and `npm run deploy`.

## Try it on your computer

Needs Node 22 or later. Run `npm install`, then `npm run dev`, and open the address it prints. Run the tests with `npm test`.

## Play on one device, or offline

Choose **Set up a game** under "Play on this device". Play alone with bots, or add up to four people and pass the device around: each person taps to show their cards when it's their turn. The game runs and saves on the device. Open the site once with a connection first; after that it opens without one, and you can add it to your home screen.

People can also share a device at an online table. In the lobby, tap **Add someone on this device**. Everyone else joins from their own phone as usual.

## House rules

- Each player bids once, starting left of the dealer. The lowest bid is 4, and each bid must beat the last one. If all pass, the dealer must bid at least 4.
- Pfeffer beats a plain 6: all six tricks, alone, while partner sits out.
- The winning bidder names trump (or no trump). The player left of the dealer leads first, whoever won the bid. With no trump, the player right of the bidder leads instead, so the bidder plays second. If they're sitting out for a Pfeffer, the next player leads.
- Making a bid scores one point per trick taken. Missing it loses 5. Pfeffer wins or loses 10 or 12, chosen by the host. The other team scores its tricks, or loses 5 if it takes none.
- Games go to 21, 32 or 42. If both teams get there on the same hand, the bidders win.

Points and winning scores are in `RULES` at the top of `public/engine.js`. If you change them, update the rules text in `public/index.html` too.

## Dropped players

Refreshing or reopening the link returns you to your seat. After 20 seconds away, a bot plays for you until you're back. After 60 seconds, someone new can take the seat if the table is otherwise full. If everyone leaves, the game waits for up to 30 days.

## Code

- `public/`: the website
- `build.js`: packs the website into one page in `dist/`, so an update can never load half-old and half-new. Wrangler runs it for you
- `public/engine.js`: rules and scoring
- `public/bot.js`: computer players, which see only what a person in that seat would
- `public/room.js`: seats, hosting, and when bots move
- `public/online.js`: the browser's connection to an online table
- `public/solo.js`: runs a table in the browser, for one person or several sharing the device
- `public/sharing.js`: what to show, and hide, when several people share a device
- `public/sw.js`: keeps a copy of the site on the device. Add any new image or font to its list, and to the one in `build.js`
- `worker/index.js`: starts and joins tables
- `worker/table.js`: one live table (a Cloudflare Durable Object), which saves after every move and sleeps when idle

The fonts are Lora and Patrick Hand (SIL Open Font License, `public/fonts-LICENSE.txt`).
