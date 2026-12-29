-- LLM Atlas: close the usage counters to browsers.
--
-- 0015_usage_ledger.sql gave usage_counters a policy that lets everyone read
-- and write every row. The anon key ships in the page, so with it anyone could
-- read who uses how much, or set their own counters back to zero.
--
-- Only the server uses this table (lib/quota/ledger.ts, service role), and the
-- service role does not need a policy. So there is none, and the client roles
-- lose their rights to the table and to the functions that change it.
--
-- Reverse with 0019_usage_counters_private_down.sql.

drop policy if exists usage_counters_all on usage_counters;
alter table usage_counters enable row level security;
revoke all on usage_counters from anon, authenticated;

revoke execute on function bump_usage(text, text, int, bigint, jsonb) from public, anon, authenticated;
revoke execute on function raise_usage(text, text, jsonb) from public, anon, authenticated;
revoke execute on function sweep_usage_counters(int) from public, anon, authenticated;
grant execute on function bump_usage(text, text, int, bigint, jsonb) to service_role;
grant execute on function raise_usage(text, text, jsonb) to service_role;
grant execute on function sweep_usage_counters(int) to service_role;
