// Shared migration marker probes.
// Each migration is associated with a key object (table/column/index/type/constraint)
// that must exist once that migration has been applied. `probeMarkers(pool)`
// returns a map of version -> boolean. Used by:
//   - check-migrations.cjs (advisory applied/missing report)
//   - run-migrations.cjs --backfill (adopt a hand-migrated DB into the version table)

async function probeMarkers(pool) {
  const [tablesR, colsR, idxR, fnR, typeR, constR, priceR, policiesR] = await Promise.all([
    pool.query("select table_name from information_schema.tables where table_schema='app'"),
    pool.query(`select table_schema || '.' || table_name || '.' || column_name as k
                from information_schema.columns
                where (table_schema = 'app') or (table_schema = 'public' and table_name = 'user')`),
    pool.query("select indexname from pg_indexes where schemaname='app'"),
    pool.query("select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app'"),
    pool.query("select typname from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'app'"),
    pool.query(`select conname, pg_get_constraintdef(oid) as def from pg_constraint
                where conname in ('dispositions_outcome_check','disposition_payouts_outcome_check')`),
    pool.query(`select is_nullable from information_schema.columns
                where table_schema='app' and table_name='campaigns' and column_name='price_cents'`),
    pool.query("select schemaname || '.' || tablename || '.' || policyname as k from pg_policies where schemaname='app'"),
  ]);

  const tables = new Set(tablesR.rows.map((r) => r.table_name));
  const cols = new Set(colsR.rows.map((r) => r.k));
  const indexes = new Set(idxR.rows.map((r) => r.indexname));
  const funcs = new Set(fnR.rows.map((r) => r.proname));
  const types = new Set(typeR.rows.map((r) => r.typname));
  const policies = new Set(policiesR.rows.map((r) => r.k));
  const deadCall = constR.rows.some((r) => r.def.includes("dead_call"));
  const priceNullable = priceR.rows[0]?.is_nullable === "YES";

  const markers = [
    ["0001", tables.has("agencies") && funcs.has("current_agency_id") && types.has("call_state")],
    ["0002", cols.has("public.user.role")],
    ["0003", tables.has("payments")],
    ["0004", cols.has("app.recordings.duration_seconds")],
    ["0005", tables.has("tutorials")],
    ["0006", tables.has("lead_tags") && tables.has("lead_notes")],
    ["0007", tables.has("dispositions") && tables.has("disposition_payouts")],
    ["0008", tables.has("agent_plans") && cols.has("app.wallet_entries.agent_id")],
    ["0009", cols.has("app.agencies.parent_agency_id") && tables.has("recruitment_invites")],
    ["0010", indexes.has("idx_calls_agent_state")],
    ["0011", deadCall],
    ["0012", tables.has("feature_requests")],
    ["0013", tables.has("skills")],
    ["0014", cols.has("app.agents.npn")],
    ["0015", cols.has("app.scripts.campaign_id")],
    ["0016", tables.has("publishers") && cols.has("app.campaigns.publisher_id")],
    ["0017", tables.has("campaign_assignments")],
    ["0018", tables.has("system_settings") && cols.has("app.agencies.head_membership_id")],
    ["0019", tables.has("wallet_transfers")],
    ["0020", cols.has("app.calls.lead_id") && cols.has("app.dispositions.annual_premium_cents")],
    ["0021", tables.has("retreaver_calls") && tables.has("rtb_reservations")],
    ["0022", tables.has("publisher_invites")],
    ["0023", cols.has("app.campaigns.retreaver_cid")],
    ["0024", priceNullable],
    ["0025", cols.has("app.recordings.provider")],
    ["0026", cols.has("app.calls.ring_started_at") && cols.has("app.calls.to_number") && cols.has("app.campaigns.ring_timeout_seconds")],
    ["0027", indexes.has("leads_public_email_uq")],
    ["0028", cols.has("app.calls.provider_agent_call_id") && indexes.has("idx_calls_provider_agent_leg")],
    // Phase D — money.
    ["0078", cols.has("app.wallet_entries.running_balance")],
    ["0079", tables.has("agency_wallets_archive") && tables.has("agency_wallet_allocations_archive") && !tables.has("agency_wallets") && !tables.has("agency_wallet_allocations")],
    ["0086", funcs.has("wallet_pot_lock")],
    ["0087", funcs.has("wallet_entries_restitch_after_statement")],
    ["0088", funcs.has("wallet_entries_append_only") && funcs.has("wallet_entries_restitch_after_statement")],
    // Phase E1 — the append-only access-evidence log.
    ["0081", tables.has("access_logs") && funcs.has("access_logs_append_only") && funcs.has("access_logs_no_truncate") && indexes.has("access_logs_created_brin_idx")],
    // Phase C7 — the post-buffer caller-ID deduction.
    ["0090", cols.has("app.calls.caller_reveal_state") && cols.has("app.calls.buffer_charge_cents") && indexes.has("idx_calls_reveal_pending")],
    ["0091", funcs.has("wallet_entries_no_truncate")],
    // Phase D8 — the 14-day agent funding lock.
    ["0092", funcs.has("agent_last_funding_at") && tables.has("agent_funding_state") && indexes.has("idx_wallet_entries_agent_funding")],
    // Phase D6 — the fee-consent event log + the per-agency plan default.
    ["0093", tables.has("fee_consent_events") && funcs.has("fee_consent_events_append_only") && funcs.has("fee_consent_events_no_truncate")],
    // Phase G1 — the Didit identity-verification verdict record (0083, applied out of order after 0097).
    ["0083", tables.has("identity_verifications") && policies.has("app.identity_verifications.agency_isolation") && indexes.has("identity_verifications_agent_created_idx") && indexes.has("identity_verifications_status_idx")],
    // Phase E5 — the log retention/purge functions.
    ["0098", funcs.has("purge_access_logs_before") && funcs.has("purge_webhook_events_before")],
    // Phase F6/F7 — Closed Sale + marketing showcase.
    ["0099", tables.has("closed_sales") && tables.has("showcase_sales") && tables.has("showcase_social_proof") && cols.has("app.agents.showcase_opt_in")],
    // Phase G4 — GHL signup sync operational trail.
    ["0095", tables.has("integration_sync_log")],
    // Signup consent evidence + the explicit signup access-log event.
    ["0100", tables.has("signup_consents") && cols.has("app.signup_consents.sms_opt_in") && cols.has("app.signup_consents.ip")],
  ];

  return Object.fromEntries(markers);
}

module.exports = { probeMarkers };