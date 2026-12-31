# Bridge: ZKTeco machine to the cloud

The online server cannot reach a machine inside a shop. The bridge runs on a PC in the shop, reads the machine every few
minutes and sends the new scans to the server over the internet. It only ever sends scans, and the server ignores ones it
already has, so it is safe to stop, restart or run twice.

## What you need
- A PC (Windows, macOS or Linux) on the **same network as the machine**, switched on during opening hours, with
  [Node.js 20 or newer](https://nodejs.org).
- The machine's address on that network (on the machine: Menu > Comm. > Ethernet). Give the machine a fixed address in the router.
- A key from the app: **Settings > ZKTeco machine > Make a key**. It is shown once. Making a new key stops the old one.

## Set up (once)
```bash
cd bridge
npm install
cp .env.example .env      # on Windows: copy .env.example .env
# edit .env: MACHINE_IP, API_URL and DEVICE_KEY
npm run once              # a test round: prints how many scans were sent
npm start                 # keeps running
```
In the app, **Today** should show the scans within a minute. With a sleeping free server the first round can take a minute.

## Keep it running
- **Windows:** create a Task Scheduler task "At log on" that runs `node bridge.mjs` in the `bridge` folder.
- **macOS / Linux:** `npm install -g pm2`, then `pm2 start bridge.mjs --name attendance-bridge && pm2 save && pm2 startup`.

## Trying it without a machine
Set `MACHINE_FILE` in `.env` to a JSON file such as `[{"userId":"5","at":"2026-12-30 09:03:00"}]` and run `npm run once`.

## If it does not work
| Message | Meaning |
|---|---|
| `The server said 401: Wrong device key.` | The key is wrong or was replaced. Make a new one and paste it into `.env`. |
| `Cannot reach https://...` | Wrong `API_URL`, or this PC is offline. |
| `Could not read the machine ...` | Wrong `MACHINE_IP` or port, the machine is off, or this PC is on another network. |

The bridge remembers how far it got in `.bridge-state.json`. Delete that file to send everything on the machine again.
