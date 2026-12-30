-- Each business has its own owner (the "super admin" role): the person who started it. Owners add their own admins.
-- There is no owner above all businesses any more.
DROP INDEX users_one_superadmin;
ALTER TABLE users DROP CONSTRAINT users_org_by_role;
-- A platform owner from an older version becomes the owner of the first business (or goes, if there is none).
UPDATE users SET org_id = (SELECT min(id) FROM organizations) WHERE role = 'superadmin' AND org_id IS NULL;
DELETE FROM users WHERE org_id IS NULL;
ALTER TABLE users ALTER COLUMN org_id SET NOT NULL;
CREATE UNIQUE INDEX users_one_owner ON users (org_id) WHERE role = 'superadmin';
