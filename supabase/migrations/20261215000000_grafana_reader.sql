-- =============================================================================
-- Role baca-saja untuk Grafana (Logging & SIEM, Monitoring & Alert)
--
-- Grafana hanya boleh membaca audit_logs. Tidak ada akses ke profiles, diplomas
-- (nama, NIM), auth.*, atau storage.* — prinsip least privilege.
--
-- Role dibuat NOLOGIN. Login + password diaktifkan terpisah:
--   - stack Docker : otomatis oleh docker/db/migrate.sh (GRAFANA_DB_PASSWORD)
--   - Supabase Cloud: jalankan sekali di SQL editor:
--       alter role grafana_reader with login password '<password acak>';
-- =============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'grafana_reader') then
    create role grafana_reader nologin noinherit;
  end if;
end
$$;

grant usage on schema public to grafana_reader;
grant select on public.audit_logs to grafana_reader;

-- audit_logs memakai RLS: beri policy SELECT khusus untuk role ini.
drop policy if exists audit_logs_grafana_select on public.audit_logs;
create policy audit_logs_grafana_select on public.audit_logs
  for select to grafana_reader
  using (true);

-- Query dashboard dibatasi agar tidak membebani database.
alter role grafana_reader set statement_timeout = '10s';
