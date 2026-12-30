-- Several businesses on one platform. The super admin (platform owner) creates a business and adds its admins.
-- Everything that belonged to "the restaurant" now belongs to an organization.

CREATE TABLE organizations (
  id              BIGSERIAL PRIMARY KEY,
  name            TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  logo            TEXT,                      -- a small image as a data address, or NULL
  theme           JSONB,                     -- { brand, accent, morning, evening } or NULL for the default colours
  device_key_hash TEXT UNIQUE,               -- sha256 of the key a bridge uses to push scans for this business
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Anything saved before this version becomes the first business.
INSERT INTO organizations (name)
SELECT COALESCE((SELECT data->>'restaurant' FROM settings LIMIT 1), 'Your Restaurant')
WHERE EXISTS (SELECT 1 FROM employees) OR EXISTS (SELECT 1 FROM settings) OR EXISTS (SELECT 1 FROM device_logs)
   OR EXISTS (SELECT 1 FROM device_syncs) OR EXISTS (SELECT 1 FROM users WHERE role <> 'superadmin');

ALTER TABLE schedules DROP CONSTRAINT schedules_employee_id_fkey;
ALTER TABLE leaves    DROP CONSTRAINT leaves_employee_id_fkey;
ALTER TABLE punches   DROP CONSTRAINT punches_employee_id_fkey;
ALTER TABLE users     DROP CONSTRAINT users_employee_id_fkey;
ALTER TABLE users     DROP CONSTRAINT users_employee_id_key;

-- employees: a machine user ID is only unique inside one business.
ALTER TABLE employees ADD COLUMN org_id BIGINT;
UPDATE employees SET org_id = (SELECT min(id) FROM organizations);
ALTER TABLE employees ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE employees DROP CONSTRAINT employees_pkey;
ALTER TABLE employees ADD PRIMARY KEY (org_id, id);
ALTER TABLE employees ADD FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE schedules ADD COLUMN org_id BIGINT;
UPDATE schedules SET org_id = (SELECT min(id) FROM organizations);
ALTER TABLE schedules ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE schedules DROP CONSTRAINT schedules_pkey;
ALTER TABLE schedules ADD PRIMARY KEY (org_id, employee_id, from_date);
ALTER TABLE schedules ADD FOREIGN KEY (org_id, employee_id) REFERENCES employees(org_id, id) ON DELETE CASCADE;

ALTER TABLE leaves ADD COLUMN org_id BIGINT;
UPDATE leaves SET org_id = (SELECT min(id) FROM organizations);
ALTER TABLE leaves ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE leaves DROP CONSTRAINT leaves_pkey;
ALTER TABLE leaves ADD PRIMARY KEY (org_id, employee_id, date);
ALTER TABLE leaves ADD FOREIGN KEY (org_id, employee_id) REFERENCES employees(org_id, id) ON DELETE CASCADE;

ALTER TABLE punches ADD COLUMN org_id BIGINT;
UPDATE punches SET org_id = (SELECT min(id) FROM organizations);
ALTER TABLE punches ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE punches DROP CONSTRAINT punches_pkey;
ALTER TABLE punches ADD PRIMARY KEY (org_id, employee_id, date);
ALTER TABLE punches ADD FOREIGN KEY (org_id, employee_id) REFERENCES employees(org_id, id) ON DELETE CASCADE;
DROP INDEX punches_date_idx;
CREATE INDEX punches_date_idx ON punches (org_id, date);

ALTER TABLE device_logs ADD COLUMN org_id BIGINT;
UPDATE device_logs SET org_id = (SELECT min(id) FROM organizations);
ALTER TABLE device_logs ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE device_logs DROP CONSTRAINT device_logs_pkey;
ALTER TABLE device_logs ADD PRIMARY KEY (org_id, device_user_id, scanned_at);
ALTER TABLE device_logs ADD FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE device_syncs ADD COLUMN org_id BIGINT;
UPDATE device_syncs SET org_id = (SELECT min(id) FROM organizations);
ALTER TABLE device_syncs ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE device_syncs ADD FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;

-- settings: one row per business.
ALTER TABLE settings ADD COLUMN org_id BIGINT;
UPDATE settings SET org_id = (SELECT min(id) FROM organizations);
ALTER TABLE settings ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE settings DROP CONSTRAINT settings_pkey;
ALTER TABLE settings DROP COLUMN id;
ALTER TABLE settings ADD PRIMARY KEY (org_id);
ALTER TABLE settings ADD FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;

-- users: the super admin belongs to no business; admins and employees belong to exactly one.
ALTER TABLE users ADD COLUMN org_id BIGINT REFERENCES organizations(id) ON DELETE CASCADE;
UPDATE users SET org_id = (SELECT min(id) FROM organizations) WHERE role <> 'superadmin';
ALTER TABLE users ADD CONSTRAINT users_org_by_role CHECK ((role = 'superadmin') = (org_id IS NULL));
ALTER TABLE users ADD CONSTRAINT users_employee_once UNIQUE (org_id, employee_id);
ALTER TABLE users ADD FOREIGN KEY (org_id, employee_id) REFERENCES employees(org_id, id);
DROP INDEX users_one_admin;               -- a business may have several admins now
CREATE INDEX users_org_idx ON users (org_id);
