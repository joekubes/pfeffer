# Pfeffer

Multiplayer Pfeffer (single deck, six cards) in the browser. Players join with a four-letter room code, and bots fill empty seats.

## Run it

Needs Node 20 or later.

    npm install
    npm start

Open http://localhost:3000. People on the same Wi-Fi can use your computer's local IP address with port 3000.

## Put it online

Any host that runs a long-lived Node process with WebSockets will do.

- **Node hosts:** build command `npm ci`, start command `npm start`. The server listens on `PORT` if it's set.
- **Docker:** `docker build -t pfeffer . && docker run -p 3000:3000 pfeffer`
- **Health check:** `/healthz`

Run exactly one instance. Tables live in memory, so a restart ends any games in progress. Static or serverless hosting won't work.

## House rules

- Each player bids once, starting left of the dealer. A bid must beat the last one. If all pass, the dealer must bid.
- Pfeffer beats a plain 6: all six tricks, alone, while partner sits out.
- The winning bidder names trump (or no trump) and leads.
- Making a bid scores one point per trick taken. Making Pfeffer scores 10 or 12, chosen by the host. Missing any bid, Pfeffer included, loses 5. Defenders always score their tricks.
- Games go to 21, 32 or 42. If both teams get there on the same hand, the bidders win.

Points and winning scores are in `RULES` at the top of `src/engine.js`. If you change them, update the rules text in `public/index.html` too.

## Dropped players

Refreshing or reopening the link returns you to your seat. After 20 seconds away, a bot plays for you until you're back. After 60 seconds, someone new can take the seat if the table is otherwise full. The game pauses if everyone leaves, and the table closes after an hour.

## Code

- `src/engine.js`: rules and scoring
- `src/bot.js`: computer players, which see only what a person in that seat would
- `src/room.js`: seats, reconnecting, bot timing
- `server.js`: web and WebSocket server
- `public/`: the browser client, with no build step

Run the tests with `npm test`. The title font is Alfa Slab One (SIL Open Font License, `public/slab-LICENSE.txt`).
