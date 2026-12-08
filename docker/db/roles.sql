-- Set password role layanan Supabase (auth, rest, storage) = POSTGRES_PASSWORD.
-- Dijalankan sekali saat volume database pertama kali dibuat.
\set pgpass `echo "$POSTGRES_PASSWORD"`

ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';
