-- Businesses started before owners existed have only admins. The first admin of each becomes its owner.
UPDATE users SET role = 'superadmin'
WHERE id IN (
  SELECT DISTINCT ON (org_id) id FROM users
  WHERE role = 'admin' AND org_id NOT IN (SELECT org_id FROM users WHERE role = 'superadmin')
  ORDER BY org_id, id
);
