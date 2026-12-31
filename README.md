# Staff attendance (backend)

Node.js + Express + PostgreSQL API for the attendance app, written in TypeScript. It stores employees, shifts, paid leave
and settings, signs people in, and reads punches from the ZKTeco machine.

## Run it

```bash
cd backend
npm install
cp .env.example .env        # then fill in JWT_SECRET (the file says how)
createdb zkteco_attendance  # or point DATABASE_URL at any empty Postgres database
npm run dev                 # creates the tables on start, then listens on :4000
```

Anyone can start a business from the sign-in page ("Start your business"). The person who does is that business's owner (the
`superadmin` role). Nobody sits above the owners.

If an owner forgets their password, reset it from the terminal:

```bash
npm run reset-password -- you@example.com 'NewPassword1'
```

Try it with two demo businesses (one with people and two months of punches), an owner, admins and an employee (empty database only): `npm run seed-demo`. To give every business that has no employees yet the same demo people and two months of scans (nothing existing is touched), run `npm run fill-demo-data`.

Production: `npm run build && npm start`. Set `NODE_ENV=production`, a long random `JWT_SECRET`, `FRONTEND_ORIGIN`,
and `TRUST_PROXY=true` behind a proxy. Serve over HTTPS. Back up the database.

## Businesses and roles

One platform, many businesses. Each business is started by its **owner** (role `superadmin`, shown as "Owner"), who adds
the business's admins and sets its name, logo and colours. Every business has its own employees, attendance, paid leave,
pay rules and machine; businesses never see each other's data. This is enforced in every query (`org_id`) and in the
database (composite keys), and a token can only ever reach its own business.

- **owner** (one per business, the person who signed up; one person can own several businesses, see below): everything an admin can do, plus adds, turns off, resets and
  removes the business's admins, changes pay rules and machine settings, and can delete the business.
- **admin** (several per business, added by the owner): employees, paid leave, payroll, sync the machine, employee logins,
  and the business's name, logo and colours. Reads the pay rules but cannot change them.
- **employee** (one login per employee, made by a manager of that business): sees only their own record.

One owner can have several businesses: `POST /business` `{ name }` starts another one, `GET /data` lists them (`businesses`), and the
owner picks which one a request is about with the `X-Org-Id` header (without it, the one they land in). Admins and employees belong to
one business and the header is ignored for them. Deleting a business with `DELETE /business` leaves the owner's other businesses; if it
was their last, the account goes too.

Accounts made by someone else get a temporary password and must choose their own at the first sign-in. A manager resets a
forgotten employee password; the owner resets an admin's; an owner's own is reset with `npm run reset-password`.
There is no email, so no self-service reset. Turning an account off, deleting it, removing an employee, or resetting a
password signs that person out at once.

Sessions: a 15 minute access token plus a 7 day refresh token that is swapped for a new one each time it is used.
A refresh token used twice ends every session of that user. Login is rate limited.

**Upgrading a single-restaurant database:** migration `003_organizations.sql` turns everything already stored into the
first business (named after the old restaurant name) and attaches its admin and employees to it.

## The machine

Punches reach the database in two ways. Both store each raw scan once, so repeating a sync never doubles anything.

1. **Pull**: the server reads the machine at the address saved in Settings, every `DEVICE_SYNC_MINUTES` minutes
   (0 turns it off) and when someone presses *Sync now*. The server must be able to reach the machine's IP and port 4370.
2. **Push**: if the server cannot reach the machine (cloud hosting), run a small bridge on the business's network that
   sends `POST /api/device/logs` with header `x-device-key: <the business's key>` and body
   `{"logs":[{"userId":"12","at":"2026-05-04 09:03:00"}]}`. An admin makes the key with `POST /api/device/key`; it is shown
   once, a new one replaces the old, and the key decides which business the scans belong to.

How scans become days: the first scan of a day is the check-in; the last is the check-out if it is at least an hour later.
For a shift that runs past midnight, a scan up to two hours after it ends belongs to the day the shift began (stored as
minutes above 1440). Anyone seen on the machine who has no details yet appears under *New from the machine*.

The pull uses the `node-zklib` package and has **not been run against a physical machine**; the rest of the pipeline is
tested with a stand-in machine. Use *Test connection* in Settings first, and check one day's punches against the machine's own report.

## API

All under `/api`. Everything except `/auth/*`, `/health` and `/device/logs` (which uses a device key) needs `Authorization: Bearer <access token>`.

| | |
|---|---|
| `POST /auth/signup` (starts a business, 5 per 15 min) · `/auth/login` · `/refresh` · `/logout` · `/change-password` · `GET /auth/me` | sign-in and sign-up |
| `GET /data` | everything the screens need (scoped to the role) |
| `POST /employees` · `PUT /employees/:id` · `POST /employees/:id/remove` · `/restore` | managers |
| `PUT` / `DELETE /employees/:id/leaves/:date` | paid leave, managers |
| `PUT /settings` | owner: pay rules and machine address of one business |
| `PUT /settings/branding` | admin or owner: `{ name, logo, theme }` of the business |
| `GET/POST /business` · `GET/POST /business/admins` · `PATCH/DELETE /business/admins/:adminId` · `POST /business/admins/:adminId/reset-password` · `DELETE /business` | owner: the business's admins, and deleting the business |
| `GET/POST /users` · `PATCH` / `DELETE /users/:id` · `POST /users/:id/reset-password` | managers: employee logins of the business |
| `GET /device/status` · `POST /device/sync` · `/device/test` · `/device/key` · `POST /device/logs` | machine |

`GET /data` also returns `org` (the business). `settings` there includes
`restaurant` (the business name), `logo` and `theme`.

## Tests

```bash
createdb zkteco_attendance_test   # once
npm test                          # 46 tests: auth, roles, employees, leave, settings, machine sync
```

The tests use `zkteco_attendance_test` (override with `TEST_DATABASE_URL`) and **empty its tables on every run**.
