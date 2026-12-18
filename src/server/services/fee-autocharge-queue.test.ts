import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  FEE_AUTOCHARGE_QUEUE,
  type FeeAutochargeConfig,
} from "@/domain/fee-autocharge";

const findDueMock = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const chargeMock = vi.hoisted(() => vi.fn(async () => null as unknown));

vi.mock("@/server/repositories/agent-fees", () => ({
  agentFees: { findDueForAutocharge: findDueMock },
}));

vi.mock("@/server/services/fee-autocharge", () => ({
  chargeAgentFee: chargeMock,
}));

const {
  processFeeAutochargeJob,
  processFeeAutochargeJobs,
  sweepFeeAutocharge,
} = await import("./fee-autocharge-queue");

const config: FeeAutochargeConfig = {
  walletDebitEnabled: true,
  sweepEnabled: true,
  sweepCron: "5 * * * *",
  retryLimit: 3,
  retryDelaySeconds: 60,
  pageSize: 500,
};

const fee = { id: "fee-1", agent_id: "agent-1", amount_cents: 5000 };

beforeEach(() => {
  vi.clearAllMocks();
  findDueMock.mockResolvedValue([]);
  chargeMock.mockResolvedValue({
    outcome: "charged",
    reason: "The fee was charged from the agent wallet.",
    feeId: "fee-1",
  });
});

describe("the fee auto-charge sweep", () => {
  it("requires BOTH rollout flags", async () => {
    const send = vi.fn(async () => undefined);
    const findDue = vi.fn(async () => [fee]);

    const onlySweep = await sweepFeeAutocharge({
      boss: { send } as never,
      findDue: findDue as never,
      config: { ...config, walletDebitEnabled: false },
    });
    const onlyDebit = await sweepFeeAutocharge({
      boss: { send } as never,
      findDue: findDue as never,
      config: { ...config, sweepEnabled: false },
    });

    expect(onlySweep).toEqual({ discovered: 0, enqueued: 0, failed: 0 });
    expect(onlyDebit).toEqual({ discovered: 0, enqueued: 0, failed: 0 });
    expect(findDue).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("reads keyset pages and never truncates the due set", async () => {
    const send = vi.fn(async () => undefined);
    findDueMock
      .mockResolvedValueOnce([fee])
      .mockResolvedValueOnce([{ ...fee, id: "fee-2" }]);

    const result = await sweepFeeAutocharge({
      boss: { send } as never,
      config: { ...config, pageSize: 1 },
    });

    expect(findDueMock).toHaveBeenNthCalledWith(1, null, 1);
    expect(findDueMock).toHaveBeenNthCalledWith(2, "fee-1", 1);
    expect(result).toEqual({ discovered: 2, enqueued: 2, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("registers the charge worker with per-job result isolation", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/worker/index.ts"),
      "utf8",
    );

    expect(source).toContain("FEE_AUTOCHARGE_QUEUE");
    expect(source).toContain("perJobResults: true");
  });

  it("sends one job per fee with bounded retry options", async () => {
    const send = vi.fn(async () => undefined);
    findDueMock.mockResolvedValue([fee, { ...fee, id: "fee-2" }]);

    await sweepFeeAutocharge({ boss: { send } as never, config });

    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(
      1,
      FEE_AUTOCHARGE_QUEUE,
      { feeId: "fee-1", agentId: "agent-1", amountCents: 5000 },
      { retryLimit: 3, retryDelay: 60 },
    );
  });

  it("continues with the next fee after one enqueue failure", async () => {
    const send = vi.fn(async (queue: string, data: { feeId: string }) => {
      if (data.feeId === "fee-1") throw new Error("queue unavailable");
      return undefined;
    });
    const error = vi.fn();
    findDueMock.mockResolvedValue([fee, { ...fee, id: "fee-2" }]);

    const result = await sweepFeeAutocharge({
      boss: { send } as never,
      config,
      error,
    });

    expect(result).toEqual({ discovered: 2, enqueued: 1, failed: 1 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "fee_autocharge_failed",
        feeId: "fee-1",
        outcome: "enqueue_failed",
      }),
    );
  });
});

describe("the per-fee charge job", () => {
  const job = {
    id: "job-1",
    data: { feeId: "fee-1", agentId: "agent-1", amountCents: 5000 },
  };

  it("completes a business outcome without a retry", async () => {
    chargeMock.mockResolvedValue({
      outcome: "insufficient_funds",
      reason: "The agent wallet has 100 cents available.",
      feeId: "fee-1",
    });

    const result = await processFeeAutochargeJob(job, { info: vi.fn(), error: vi.fn() });

    expect(result).toMatchObject({
      id: "job-1",
      status: "completed",
      output: { outcome: "insufficient_funds" },
    });
    expect(chargeMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a transient error retryable", async () => {
    chargeMock.mockRejectedValue(new Error("database unavailable"));
    const error = vi.fn();

    const result = await processFeeAutochargeJob(job, { info: vi.fn(), error });

    expect(result).toMatchObject({
      status: "failed",
      output: { outcome: "transient_error", retryable: true },
    });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "fee_autocharge_retryable_error",
        feeId: "fee-1",
        agentId: "agent-1",
        amountCents: 5000,
      }),
    );
  });

  it("uses per-job results so one failure does not fail the batch", async () => {
    chargeMock
      .mockResolvedValueOnce({
        outcome: "charged",
        reason: "charged",
        feeId: "fee-1",
      })
      .mockRejectedValueOnce(new Error("network unavailable"));

    const results = await processFeeAutochargeJobs(
      [job, { ...job, id: "job-2" }],
      { info: vi.fn(), error: vi.fn() },
    );

    expect(results.map((result) => result.status)).toEqual(["completed", "failed"]);
    expect(results[1].output.retryable).toBe(true);
  });

  it("never logs consent, IP, user-agent or device evidence", async () => {
    const info = vi.fn();
    const error = vi.fn();
    chargeMock.mockResolvedValue({
      outcome: "consent_required",
      reason: "The agent has not granted consent.",
      feeId: "fee-1",
    });

    await processFeeAutochargeJob(job, { info, error });

    const serialized = JSON.stringify([...info.mock.calls, ...error.mock.calls]);
    expect(serialized).not.toMatch(/consent_text|device_fingerprint|user-agent|x-forwarded-for|203\.0\.113/);
  });
});
