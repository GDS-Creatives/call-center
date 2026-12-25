import "dotenv/config";
import { PgBoss } from "pg-boss";
import { routeCall, finalizeCall } from "@/server/services/call-orchestrator";
import { syncRetreaverCalls } from "@/server/services/retreaver";
import { syncRetreaverCampaigns } from "@/server/services/retreaver-campaigns";
import { linkRetreaverCalls, backfillAttribution } from "@/server/services/retreaver-link";
import { expireStaleRtbReservations } from "@/server/services/retreaver-rtb";
import { runCallMaintenance } from "@/server/services/call-cleanup";
import { generateMonthlyFees, generateWeeklyInvoices } from "@/server/services/agent-fees";
import { purgeExpiredRecordings } from "@/server/services/recording-purge";
import { runLogMaintenance } from "@/server/services/log-maintenance";
import { storeRecording, type StoreRecordingInput } from "@/server/services/recording-store";
import { attachBossErrorGuard } from "@/server/services/boss";
import { ensureBufferCharge, sweepPendingBufferCalls } from "@/server/services/buffer-charge";
import { BUFFER_CHARGE_QUEUE, enqueueBufferCharge } from "@/server/services/buffer-queue";
import { sweepFundingLocks } from "@/server/services/agent-funding-lock";
import { retryFailedGhlSyncs } from "@/server/services/ghl-sync";
import { feeAutochargeConfig } from "@/domain/fee-autocharge";
import {
  FEE_AUTOCHARGE_QUEUE,
  FEE_AUTOCHARGE_SWEEP_QUEUE,
  processFeeAutochargeJobs,
  sweepFeeAutocharge,
} from "@/server/services/fee-autocharge-queue";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required for call-worker");

// useListenNotify wakes workers the moment a job lands (Postgres NOTIFY) so a
// route-call job is picked up without waiting out the poll interval. It needs
// a session-pinned connection; through a transaction-pooling proxy pg-boss
// warns and falls back to polling (pollingIntervalSeconds on the queue).
const boss = new PgBoss({ connectionString, schema: "jobs", useListenNotify: true });

// A dropped Postgres connection makes pg-boss emit 'error'. Node treats an
// unhandled 'error' event as fatal, so a flaky DB would kill the worker and
// silently stop routing/failover/invoice jobs. Log it and keep the worker
// alive — pg-boss's pool reconnects on the next poll.
attachBossErrorGuard(boss);

async function main() {
  await boss.start();

  // Ensure every queue exists before scheduling — pg-boss schedule() inserts
  // into jobs.schedule, which has a FK to jobs.queue, but does NOT create the
  // queue itself. createQueue is idempotent.
  for (const name of [
    "route-call",
    "finalize-call",
    "store-recording",
    "sync-retreaver-calls",
    "link-retreaver-calls",
    "sync-retreaver-campaigns",
    "expire-ringing-calls",
    "expire-rtb-reservations",
    "generate-agent-fees",
    "generate-weekly-invoices",
    "purge-expired-recordings",
    "logs-maintenance",
    BUFFER_CHARGE_QUEUE,
    "sweep-buffer-charges",
    "sweep-funding-locks",
    "retry-ghl-syncs",
    FEE_AUTOCHARGE_SWEEP_QUEUE,
    FEE_AUTOCHARGE_QUEUE,
  ]) {
    await boss.createQueue(name);
  }

  // Phase C7: the safety net for the buffer-crossing reveal+deduction event.
  // The NORMAL trigger is a delayed `charge-buffer` job scheduled at
  // connected_at + buffer_seconds. This 30s sweep catches any call whose
  // job was never enqueued (the queue was down when the call connected) so
  // a pending reveal can never sit undecided forever.
  await boss.schedule("sweep-buffer-charges", "*/30 * * * * *");

  // ~30s cadence: the per-campaign ring_timeout_seconds drives accuracy, this
  // just bounds how stale a no-answer can get before failover kicks in.
  // runCallMaintenance serializes the sweep across instances (advisory lock),
  // and per-row dialing/failover is claim-guarded, so overlapping ticks are safe.
  await boss.schedule("expire-ringing-calls", "*/30 * * * * *");

  // 1st of month: Dialer Fee rows for active POSTPAID plan agents only
  // (pay-as-you-go agents are per-call only — no monthly Software Access fee).
  // Monday 00:00: weekly per-agency invoice from pending fees (client Q6).
  await boss.schedule("generate-agent-fees", "0 0 1 * *");
  await boss.schedule("generate-weekly-invoices", "0 0 * * 1");
  // Recording retention: daily sweep of expired purge_at rows.
  await boss.schedule("purge-expired-recordings", "0 2 * * *");

  // Phase E5: daily log-evidence maintenance. Creates the missing monthly
  // partitions for app.access_logs and app.webhook_events (a few months
  // ahead, with the per-partition TRUNCATE guard), drops the partitions
  // entirely older than the retention window, purges the boundary partition
  // through the migration-0098 SECURITY DEFINER function, and emits the 70%
  // storage-budget alert into app.outbox. Every step is idempotent and the
  // service serialises overlapping runs with an advisory lock.
  await boss.schedule("logs-maintenance", "30 2 * * *");

  // D8: the daily funding sweep. It writes ONLY the day-10 warning, the
  // day-14 lock notice and the unlock notice into app.outbox — each with a
  // deterministic id, so a repeated run writes nothing twice. It never moves
  // money and never unlocks anybody: the lock is a predicate over the
  // append-only ledger, recomputed on every read.
  await boss.schedule("sweep-funding-locks", "10 3 * * *");

  // G4: retry failed GoHighLevel contact syncs (flag off = immediate no-op).
  await boss.schedule("retry-ghl-syncs", "*/15 * * * *");

  // D6 slice 2: discovery never debits. It sends one isolated charge job
  // per due fee; each job alone owns its bounded retry history.
  await boss.schedule(FEE_AUTOCHARGE_SWEEP_QUEUE, feeAutochargeConfig().sweepCron);

  if (process.env.RETREAVER_API_KEY && process.env.RETREAVER_COMPANY_ID) {
    await boss.schedule("sync-retreaver-calls", "*/10 * * * *");
    await boss.schedule("link-retreaver-calls", "*/5 * * * *");
    // Campaign metadata (names, pause state, deletions) refreshes on its own
    // so the dashboard never drifts from Retreaver between manual syncs.
    await boss.schedule("sync-retreaver-campaigns", "*/10 * * * *");
    await boss.schedule("expire-rtb-reservations", "*/5 * * * *");
    // NOTE (client decision): the offer-wallet auto-pause sweep is OFF.
    // Retreaver campaigns stay exactly as a human left them — no automatic
    // pausing on low funding. Manual Pause/Resume in Retreaver or the
    // campaign status dropdown remain the only controls.
  }

  // Per-job settlement: each route-call job fails independently so pg-boss
  // retries (retryLimit 2 / retryDelay 3, set at send time) apply per job. The
  // job is idempotent via the routing→ringing claim, so redelivery is safe.
  await boss.work("route-call", {
    localConcurrency: 12,
    perJobResults: true,
    batchSize: 5,
    pollingIntervalSeconds: 0.5,
    burstWhenBatchFull: true,
    notify: true,
  }, async (jobs) => {
    const results: Array<{ id: string; status: "completed" | "failed"; output?: unknown }> = [];
    for (const job of jobs) {
      try {
        const { callId } = job.data as { callId: string };
        const result = await routeCall(callId);
        console.info(JSON.stringify({ event: "call_routed", jobId: job.id, callId, selected: result.selected, claimed: result.claimed }));
        results.push({ id: job.id, status: "completed", output: { callId, selected: result.selected } });
      } catch (error) {
        console.error(JSON.stringify({ event: "route_failed", jobId: job.id, error: String(error) }));
        results.push({ id: job.id, status: "failed", output: { callId: (job.data as { callId: string })?.callId, error: String(error) } });
      }
    }
    return results;
  });

  await boss.work("finalize-call", { localConcurrency: 6, notify: true, pollingIntervalSeconds: 0.5 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const { callId } = job.data as { callId: string };
        const result = await finalizeCall(callId);
        console.info(JSON.stringify({ event: "call_finalized", jobId: job.id, callId, result }));
      } catch (error) {
        console.error(JSON.stringify({ event: "finalize_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  // Phase C7: the buffer-crossing reveal+deduction event. The job is
  // scheduled with a delay of the campaign's buffer_seconds from the moment
  // the call connected. `ensureBufferCharge` is idempotent (a persisted
  // verdict guard + a unique idempotency key), so a retry, a duplicated
  // worker, or a redelivered webhook can never charge twice.
  await boss.work(BUFFER_CHARGE_QUEUE, { localConcurrency: 6, notify: true, pollingIntervalSeconds: 0.5 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const { callId } = job.data as { callId: string };
        const outcome = await ensureBufferCharge(callId);
        if (outcome.status === "not_crossed") {
          // The job woke BEFORE the buffer elapsed (clock skew between the
          // app server and the database, or a job scheduled early). A
          // COMPLETED job is never retried, so completing here would leave
          // the call unsettled until the 30s sweep. Re-schedule it for the
          // right moment instead: `enqueueBufferCharge` measures the delay
          // from `connected_at`, so it lands exactly on the crossing.
          await enqueueBufferCharge(callId).catch((e: unknown) => {
            console.error(`[worker] buffer-charge re-enqueue failed: ${String(e)}`);
          });
        }
        console.info(JSON.stringify({ event: "buffer_charge", jobId: job.id, callId, outcome }));
      } catch (error) {
        console.error(JSON.stringify({ event: "buffer_charge_failed", jobId: job.id, error: String(error) }));
        // Rethrow so pg-boss retries (retryLimit/retryDelay set at send time).
        throw error;
      }
    }
  });

  // The safety net: any call whose buffer elapsed while its delayed job was
  // missing (the queue was down when the call connected) is settled here.
  await boss.work("sweep-buffer-charges", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const result = await sweepPendingBufferCalls();
        console.info(JSON.stringify({ event: "buffer_charges_swept", jobId: job.id, ...result }));
      } catch (error) {
        // Scheduled reconciliation: don't retry the job itself — the next
        // 30s tick re-runs the sweep.
        console.error(JSON.stringify({ event: "buffer_charge_sweep_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("sync-retreaver-calls", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const stored = await syncRetreaverCalls();
        console.info(JSON.stringify({ event: "retreaver_synced", jobId: job.id, stored }));
      } catch (error) {
        console.error(JSON.stringify({ event: "retreaver_sync_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("sync-retreaver-campaigns", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const result = await syncRetreaverCampaigns({});
        console.info(JSON.stringify({ event: "retreaver_campaigns_synced", jobId: job.id, ...result }));
      } catch (error) {
        console.error(JSON.stringify({ event: "retreaver_campaigns_sync_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("link-retreaver-calls", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const { linked } = await linkRetreaverCalls();
        // Phase 2.2: repair rows ingested before afid/cid provisioning.
        const backfilled = await backfillAttribution().catch(() => ({ publishers: 0, campaigns: 0 }));
        console.info(JSON.stringify({ event: "retreaver_linked", jobId: job.id, linked, backfilled }));
      } catch (error) {
        console.error(JSON.stringify({ event: "retreaver_link_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("store-recording", { localConcurrency: 3 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const stored = await storeRecording(job.data as StoreRecordingInput);
        console.info(JSON.stringify({ event: "recording_stored", jobId: job.id, callId: stored.call_id, url: stored.storage_path.slice(0, 64) }));
      } catch (error) {
        console.error(JSON.stringify({ event: "recording_store_failed", jobId: job.id, error: String(error) }));
        throw error; // pg-boss retries (retryLimit/retryDelay set at send time)
      }
    }
  });

  await boss.work("expire-ringing-calls", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const { expired, requeued, stuckFailed, presenceExpired, skipped } = await runCallMaintenance();
        console.info(JSON.stringify({ event: "ringing_expired", jobId: job.id, expired, requeued, stuckFailed, presenceExpired, skipped }));
      } catch (error) {
        // Scheduled reconciliation: don't retry the job itself — next 30s tick re-runs the sweep.
        console.error(JSON.stringify({ event: "ringing_expire_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("expire-rtb-reservations", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const expired = await expireStaleRtbReservations();
        console.info(JSON.stringify({ event: "rtb_expired", jobId: job.id, expired }));
      } catch (error) {
        console.error(JSON.stringify({ event: "rtb_expire_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("generate-agent-fees", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const { generated, skipped } = await generateMonthlyFees();
        console.info(JSON.stringify({ event: "agent_fees_generated", jobId: job.id, generated, skipped }));
      } catch (error) {
        console.error(JSON.stringify({ event: "agent_fees_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("generate-weekly-invoices", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const { invoices: created, feesIncluded, emailsSent } = await generateWeeklyInvoices();
        console.info(JSON.stringify({ event: "weekly_invoices_generated", jobId: job.id, created, feesIncluded, emailsSent }));
      } catch (error) {
        console.error(JSON.stringify({ event: "weekly_invoices_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("purge-expired-recordings", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const { purged } = await purgeExpiredRecordings();
        console.info(JSON.stringify({ event: "recordings_purged", jobId: job.id, purged }));
      } catch (error) {
        console.error(JSON.stringify({ event: "recordings_purge_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("logs-maintenance", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const result = await runLogMaintenance();
        if (result.skipped) {
          console.info(JSON.stringify({ event: "logs_maintenance_skipped", jobId: job.id }));
          continue;
        }
        console.info(JSON.stringify({
          event: "logs_maintenance_completed",
          jobId: job.id,
          retention_days: result.retention_days,
          cutoff: result.cutoff,
          created: result.created.length,
          guarded: result.guarded.length,
          dropped: result.dropped.length,
          purged: result.purged,
          storage_percentage: result.storage?.percentage ?? null,
          storage_alert: result.alert_sent,
        }));
      } catch (error) {
        // Scheduled reconciliation: don't retry the job itself — the next daily tick re-runs it.
        console.error(JSON.stringify({ event: "logs_maintenance_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("sweep-funding-locks", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const result = await sweepFundingLocks();
        console.info(JSON.stringify({ event: "funding_locks_swept", jobId: job.id, ...result }));
      } catch (error) {
        console.error(JSON.stringify({ event: "funding_locks_sweep_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work("retry-ghl-syncs", { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const result = await retryFailedGhlSyncs();
        console.info(JSON.stringify({ event: "ghl_sync_retried", jobId: job.id, ...result }));
      } catch (error) {
        console.error(JSON.stringify({ event: "ghl_sync_retry_failed", jobId: job.id, error: String(error) }));
      }
    }
  });

  await boss.work(FEE_AUTOCHARGE_SWEEP_QUEUE, { localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const result = await sweepFeeAutocharge({ boss });
        console.info(JSON.stringify({ event: "fee_autocharge_sweep_completed", jobId: job.id, ...result }));
      } catch (error) {
        console.error(JSON.stringify({
          event: "fee_autocharge_failed",
          jobId: job.id,
          outcome: "sweep_failed",
          reason: String(error).slice(0, 200),
        }));
      }
    }
  });

  await boss.work(
    FEE_AUTOCHARGE_QUEUE,
    {
      localConcurrency: 6,
      perJobResults: true,
      notify: true,
      pollingIntervalSeconds: 0.5,
    },
    async (jobs) => processFeeAutochargeJobs(jobs),
  );

  console.info("call-worker ready");
}

main().catch((error) => { console.error(error); process.exit(1); });
