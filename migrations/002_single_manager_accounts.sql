-- One restaurant: exactly one super admin and at most one admin. Employee accounts are not limited.
CREATE UNIQUE INDEX users_one_superadmin ON users (role) WHERE role = 'superadmin';
CREATE UNIQUE INDEX users_one_admin ON users (role) WHERE role = 'admin';
