# Putting it online for free

Website on **Vercel**, API on **Render** (free web service), database on **Neon** (free Postgres). Free plans change, so
check each service's current limits when you sign up. Nothing secret goes in git: keys live only in each service's settings.

```
 shop PC + ZKTeco machine ──bridge──►  Render (API)  ◄──►  Neon (Postgres)
                                          ▲
                              Vercel (website) ── people's browsers
```

## 1. Database (Neon), 5 minutes
1. Sign up at neon.tech and create a project (for Pakistan pick **AWS Asia Pacific 1, Singapore**, and keep Render in the same region: Singapore).
2. Copy the **connection string**. It looks like `postgres://user:pass@ep-xxxx.neon.tech/neondb?sslmode=require`.
   Keep `sslmode=require` at the end. Tables are created by the API itself the first time it starts.

## 2. API (Render), 10 minutes
1. Push this repo to GitHub (branch `deployment`, or merge it into `main`).
2. On render.com: **New > Blueprint**, pick the repo. It reads `render.yaml` and creates the web service on the free plan.
3. When asked, fill in the two values that are not stored in git:
   - `DATABASE_URL`: the Neon string from step 1.
   - `FRONTEND_ORIGIN`: the website address, for example `https://your-app.vercel.app` (no slash at the end).
     Several addresses can be separated with commas. Until Vercel is set up, put a placeholder and change it later.
4. `JWT_SECRET` is generated for you. Do not change it later unless you want everyone signed out.
5. After the first deploy, open `https://<your-service>.onrender.com/api/health`. It should answer `{"ok":true}`.

The settings `render.yaml` applies: `NODE_ENV=production`, `TRUST_PROXY=true` (so the sign-in limit counts each person, not
Render's proxy), `APP_TIMEZONE=Asia/Karachi` (change it in the dashboard for another zone) and `DEVICE_SYNC_MINUTES=0`
(the cloud cannot reach a machine inside a shop, so machines push through the bridge instead).
In production the API refuses to start without `DATABASE_URL` and `FRONTEND_ORIGIN`.

## 3. Website (Vercel), 10 minutes
Import the frontend repo. Add environment variables, then deploy:
- `VITE_USE_BACKEND` = `true`
- `VITE_API_URL` = `https://<your-service>.onrender.com`

Then put the Vercel address into Render's `FRONTEND_ORIGIN` and let it redeploy. The frontend repo's `vercel.json` makes page
refreshes and direct links work.

## 4. Keep it awake
A free Render service sleeps after about 15 minutes without a request, and the first request afterwards takes up to a minute.
At cron-job.org create a job that opens `https://<your-service>.onrender.com/api/health` every 10 minutes.
`/api/health` does not touch the database on purpose, so Neon's free database can still sleep when nobody is using the app
(it wakes in about a second and a free account has limited compute hours).

## 5. First use
Open the website and press **Start your business**. You become the owner of that business and can add admins and staff.
Optional demo data: set `DATABASE_URL` in your terminal and run `npm run fill-demo-data`.
If an owner forgets their password: `DATABASE_URL=... npm run reset-password -- you@example.com 'NewPassword1'`.

## 6. Machines (the bridge)
See [bridge/README.md](bridge/README.md). Each business installs the bridge once on a PC in the shop, using the key from
**Settings > ZKTeco machine > Make a key**.

## 7. Backups
The free database has no backups. Once a week, from your own computer:

```bash
DATABASE_URL='postgres://...neon.tech/neondb?sslmode=require' ./scripts/backup.sh
```

It saves a dated `.sql` file in `backups/` and keeps the newest twelve. To restore into an empty database:
`psql "$NEW_DATABASE_URL" < backups/attendance-....sql`.

## If something is wrong
- **The website says it cannot reach the server:** the API may be waking up. Wait a minute and try again.
- **A browser error mentions CORS:** `FRONTEND_ORIGIN` does not match the website address exactly (check `https`, and no trailing slash).
- **The API log says the database connection failed:** check `DATABASE_URL`, and that it ends with `?sslmode=require`.
- **Everyone gets "Too many attempts":** `TRUST_PROXY` is not `true`.
- **Scans are not arriving:** check the bridge window on the shop PC; see its README.

## Moving off the free plans later
Nothing in the code changes. In Render pick a paid instance (it stops sleeping). In Neon move to a plan with backups, or point
`DATABASE_URL` at any other Postgres 15+ database.

## Alternative: run the API on Vercel (free, no card)

Branch `vercel-demo` runs the whole API as one Vercel function (`api/index.js`, built from `dist/`). Good for a demo.
1. Vercel → Add New → Project → import `zktecho-backend`, branch `vercel-demo`. Keep the detected settings.
2. Environment variables: `DATABASE_URL` (Neon, pooled), `JWT_SECRET` (long random text), `FRONTEND_ORIGIN` (the frontend's address),
   `NODE_ENV=production`, `TRUST_PROXY=true`, `APP_TIMEZONE=Asia/Karachi`, `DEVICE_SYNC_MINUTES=0`, `DB_POOL_MAX=3`.
3. Deploy, then open `<address>/api/health`.
The machine bridge (`bridge/`) still works: it pushes scans to this address.
