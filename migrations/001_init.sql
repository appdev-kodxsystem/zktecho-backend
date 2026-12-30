CREATE TABLE employees (
  id            TEXT PRIMARY KEY,               -- the machine's user ID
  name          TEXT NOT NULL DEFAULT '',
  job           TEXT NOT NULL DEFAULT '',
  salary        INTEGER CHECK (salary IS NULL OR salary > 0),
  joined        DATE NOT NULL,
  removed_last_day DATE,
  removed_by    TEXT CHECK (removed_by IN ('admin', 'superadmin')),
  removed_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE schedules (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  from_date   DATE NOT NULL,
  shift       TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
  weekly_off  SMALLINT CHECK (weekly_off BETWEEN 0 AND 6),
  PRIMARY KEY (employee_id, from_date)
);

CREATE TABLE leaves (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date        DATE NOT NULL,
  by_role     TEXT NOT NULL CHECK (by_role IN ('admin', 'superadmin')),
  marked_on   DATE NOT NULL,
  reason      TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (employee_id, date)
);

-- One working day: minutes after midnight of `date` (an evening check-out after midnight is above 1440).
CREATE TABLE punches (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date        DATE NOT NULL,
  in_minutes  INTEGER,
  out_minutes INTEGER,
  PRIMARY KEY (employee_id, date)
);
CREATE INDEX punches_date_idx ON punches (date);

-- Every raw scan from the machine, kept so punches can be rebuilt and a re-sync never duplicates.
CREATE TABLE device_logs (
  device_user_id TEXT NOT NULL,
  scanned_at     TIMESTAMP NOT NULL,            -- wall-clock time at the restaurant
  PRIMARY KEY (device_user_id, scanned_at)
);

CREATE TABLE device_syncs (
  id          BIGSERIAL PRIMARY KEY,
  source      TEXT NOT NULL CHECK (source IN ('pull', 'push')),
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  ok          BOOLEAN,
  fetched     INTEGER NOT NULL DEFAULT 0,
  inserted    INTEGER NOT NULL DEFAULT 0,
  error       TEXT
);

-- A single row holding everything on the Settings page.
CREATE TABLE settings (
  id         BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  data       JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('employee', 'admin', 'superadmin')),
  employee_id   TEXT UNIQUE REFERENCES employees(id),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (role <> 'employee' OR employee_id IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_idx ON users (lower(email));

CREATE TABLE refresh_tokens (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
