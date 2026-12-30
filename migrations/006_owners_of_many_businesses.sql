-- One person can own several businesses. Each business has exactly one owner; an owner may have many businesses.
-- users.org_id stays as the business an owner lands in by default.
CREATE TABLE business_owners (
  org_id  BIGINT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX business_owners_user_idx ON business_owners (user_id);
INSERT INTO business_owners (org_id, user_id) SELECT org_id, id FROM users WHERE role = 'superadmin';
