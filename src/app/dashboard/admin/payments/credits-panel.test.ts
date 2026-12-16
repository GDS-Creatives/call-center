import { describe, expect, it } from "vitest";

import {
  IMPORT_UNKNOWN_OUTCOME_MESSAGE,
  SINGLE_UNKNOWN_OUTCOME_MESSAGE,
  classifyBulkImportResult,
  createImportErrorState,
  createImportSuccessState,
  directTargetKinds,
  getTrailViewState,
  isExactTargetIdentifier,
  isUnknownOutcomeStatus,
  normalizeSafeAmountCents,
  readBulkImportSuccess,
  readSingleAdjustmentSuccess,
  resolveCsvSelection,
  resolveExactTarget,
  validateCsvImport,
  type BulkResult,
} from "./credits-panel";

/**
 * Regression tests for the D3 Admin Credits review findings.
 *
 * The repository does not use @testing-library/react, so these tests pin the
 * panel's pure state/validation contracts rather than adding a new dependency.
 */

describe("CSV selection race", () => {
  it("ignores a slow read from an older file selection", () => {
    const currentGeneration = 2;

    expect(
      resolveCsvSelection(currentGeneration, {
        generation: 1,
        name: "first.csv",
        text: "first",
      }),
    ).toBeNull();
    expect(
      resolveCsvSelection(currentGeneration, {
        generation: 2,
        name: "second.csv",
        text: "second",
      }),
    ).toEqual({ name: "second.csv", text: "second" });
  });
});

describe("honest network outcome", () => {
  it("uses unknown-outcome wording and never calls the result applied", () => {
    for (const message of [SINGLE_UNKNOWN_OUTCOME_MESSAGE, IMPORT_UNKNOWN_OUTCOME_MESSAGE]) {
      expect(message).toMatch(/could not confirm the result/i);
      expect(message).toMatch(/check the ledger before retrying/i);
      expect(message).not.toMatch(/\b(applied|succeeded|failed)\b/i);
    }
  });

  it("treats timeout and intermediary statuses as unknown", () => {
    expect(isUnknownOutcomeStatus(408)).toBe(true);
    expect(isUnknownOutcomeStatus(504)).toBe(true);
    expect(isUnknownOutcomeStatus(500)).toBe(false);
    expect(isUnknownOutcomeStatus(422)).toBe(false);
  });

  it("requires an explicit success envelope before claiming success", () => {
    expect(
      readSingleAdjustmentSuccess({
        success: true,
        data: {
          entryId: "entry-1",
          amountCents: 2500,
          balanceAfter: 7500,
          label: "Agent (AG-0002)",
        },
      }),
    ).toEqual({
      ok: true,
      data: {
        entryId: "entry-1",
        amountCents: 2500,
        balanceAfter: 7500,
        label: "Agent (AG-0002)",
      },
    });

    expect(
      readSingleAdjustmentSuccess({
        data: {
          entryId: "entry-1",
          amountCents: 2500,
          balanceAfter: 7500,
          label: "Agent (AG-0002)",
        },
      }),
    ).toEqual({ ok: false });
  });

  it("rejects a bulk success result containing an unsafe amount", () => {
    const body = {
      success: true,
      data: {
        batchId: "batch-1",
        contentFingerprint: "fingerprint-1",
        applied: 1,
        skipped: 0,
        lines: [
          {
            line: 2,
            kind: "agent",
            target: "AG-0002",
            label: "Agent (AG-0002)",
            amountCents: 12.345,
            reason: null,
            status: "applied",
            entryId: "entry-1",
            balanceAfter: 1234,
            message: null,
          },
        ],
        errors: [],
      },
    };

    expect(readBulkImportSuccess(body)).toEqual({ ok: false });
  });
});

describe("safe-integer money normalization", () => {
  it("accepts cents only and rejects fractions, NaN, and overflow", () => {
    expect(normalizeSafeAmountCents("12.34")).toBe(1234);
    expect(normalizeSafeAmountCents("12.345")).toBeNull();
    expect(normalizeSafeAmountCents("1e309")).toBeNull();
    expect(normalizeSafeAmountCents("NaN")).toBeNull();
    expect(normalizeSafeAmountCents("90071992547409.92")).toBeNull();
  });

  it("rejects an invalid CSV amount before the request and names the row", () => {
    const result = validateCsvImport(
      "kind,target,amount,direction,reason\nagent,AG-0002,12.345,credit,Bad amount",
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatch(/^Row 2:/);
      expect(result.errors[0]).toMatch(/amount/i);
    }
  });

  it("rejects scientific notation before the request and names the row", () => {
    const result = validateCsvImport(
      "kind,target,amount,direction,reason\nagent,AG-0002,1e309,credit,Bad amount",
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatch(/^Row 2:/);
  });
});

describe("mutually exclusive trail/import states", () => {
  it("returns exactly one discriminated trail view state", () => {
    expect(getTrailViewState("Network error", true, 0)).toEqual({ kind: "loading" });
    expect(getTrailViewState("Network error", false, 0)).toEqual({
      kind: "error",
      message: "Network error",
    });
    expect(getTrailViewState(null, false, 0)).toEqual({ kind: "idle" });
    expect(getTrailViewState(null, false, 2)).toEqual({ kind: "success", rowCount: 2 });
    expect(getTrailViewState("Network error", false, 2)).toEqual({
      kind: "partial",
      rowCount: 2,
      message: "Network error",
    });
  });

  it("keeps import success and failure in separate discriminated states", () => {
    const failed = createImportErrorState("Import failed", ["Row 2: invalid amount"]);
    expect(failed.kind).toBe("error");
    expect("result" in failed).toBe(false);
    expect("errors" in failed && failed.errors).toEqual(["Row 2: invalid amount"]);

    const result: BulkResult = {
      batchId: "batch-1",
      contentFingerprint: "fingerprint-1",
      applied: 1,
      skipped: 0,
      lines: [],
      errors: [],
    };
    const succeeded = createImportSuccessState("Import succeeded", result);
    expect(succeeded.kind).toBe("success");
    expect("errors" in succeeded).toBe(false);
    expect(classifyBulkImportResult(result)).toBe("success");
  });

  it("models a skipped line as partial rather than a full success", () => {
    const result: BulkResult = {
      batchId: "batch-1",
      contentFingerprint: "fingerprint-1",
      applied: 1,
      skipped: 1,
      lines: [],
      errors: [],
    };

    expect(classifyBulkImportResult(result)).toBe("partial");
    expect(createImportSuccessState("Partly imported", result).kind).toBe("partial");
  });
});

describe("exact target identifiers", () => {
  it("accepts only API-resolvable identifiers and refuses display names", () => {
    expect(isExactTargetIdentifier("agent", "AG-0002")).toBe(true);
    expect(isExactTargetIdentifier("agent", "agent@example.com")).toBe(true);
    expect(isExactTargetIdentifier("agent", "Agent Display Name")).toBe(false);
    expect(isExactTargetIdentifier("agency", "AC-0001")).toBe(true);
    expect(isExactTargetIdentifier("agency", "agency-slug")).toBe(true);
    expect(isExactTargetIdentifier("agency", "Agency Display Name")).toBe(false);
  });

  it("refuses an unresolved target before the request", () => {
    expect(resolveExactTarget("agent", "Agent Display Name").ok).toBe(false);
    expect(resolveExactTarget("agent", "AG-0002")).toEqual({ ok: true, target: "AG-0002" });
  });

  it("keeps uuid direct targets kind-explicit under the All filter", () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    expect(directTargetKinds(uuid, "all")).toEqual(["agent", "agency"]);
    expect(directTargetKinds(uuid, "agent")).toEqual(["agent"]);
    expect(directTargetKinds(uuid, "agency")).toEqual(["agency"]);
  });
});
