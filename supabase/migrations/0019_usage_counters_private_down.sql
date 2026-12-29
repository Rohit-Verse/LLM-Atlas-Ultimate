-- Reverses 0019_usage_counters_private.sql: the counters are open again, as
-- 0015_usage_ledger.sql left them. Do not run this on a public deployment.

grant execute on function bump_usage(text, text, int, bigint, jsonb) to public, anon, authenticated;
grant execute on function raise_usage(text, text, jsonb) to public, anon, authenticated;
grant execute on function sweep_usage_counters(int) to public, anon, authenticated;
grant all on usage_counters to anon, authenticated;

drop policy if exists usage_counters_all on usage_counters;
create policy usage_counters_all on usage_counters for all using (true) with check (true);
