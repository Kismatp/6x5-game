# Fourfold

Tic-tac-toe on a 6×5 board, played for points on a 3D table.
Play a friend on the same screen or online, or the computer at three levels.

## Rules

- Three in a row, in any direction, scores 1 point. Four in a row scores 2.
- Each cell beyond that adds one more: five scores 3, six scores 4.
- Extending your three into a four adds 1 point, for 2 in total.
- The coin on each line shows what that line is worth.
- One piece can score in several directions at once.
- The game ends when all 30 boxes are full. Most points wins.
- The starting player swaps every game.

## Online play

One player creates a game and sends the link or the five-character code. Moves
travel through free public MQTT servers (EMQX, HiveMQ and Mosquitto, all three at
once), so there is nothing to host and no account needed. If a connection drops,
both sides reconnect and the game carries on.

These servers are public and meant for light use. Only moves and scores are sent,
never anything personal. To use your own server, change the list in `src/bus.js`.

## Run it

    npm install
    npm run dev      # local development
    npm test         # rules and computer-opponent tests
    npm run build    # static site in dist/

## Deploy

The build is plain static files, with no server needed.

- **Vercel or Netlify:** import the repository. Build command `npm run build`, output folder `dist`.
- **Anything else (GitHub Pages, Cloudflare Pages, your own host):** upload the contents of `dist/`. Asset paths are relative, so a subfolder works too.

## Keys

Arrow keys move around the board, Enter places a mark, U undoes, N starts a new game.

## Where things are

| File | What it does |
|---|---|
| `src/rules.js` | Board size and scoring |
| `src/ai.js` | Computer opponent (runs in `ai.worker.js`, off the main thread) |
| `src/main.js` | Game flow, input and the scoreboard |
| `src/scene.js` | The 3D board, pieces, lighting and camera (three.js) |
| `src/style.css` | Page layout and colours |
| `src/net.js` | Online rooms: joining, reconnecting, keeping boards the same |
| `src/bus.js` | Message channel over the public servers |
| `src/sound.js` | Synthesised sound effects |

Without WebGL the game falls back to a flat board with the same rules.
