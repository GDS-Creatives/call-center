import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  FEE_AUTOCHARGE_AUDIT_ACTION,
  FEE_AUTOCHARGE_DEFAULT_PAGE_SIZE,
  FEE_AUTOCHARGE_DEFAULT_RETRY_DELAY_SECONDS,
  FEE_AUTOCHARGE_DEFAULT_RETRY_LIMIT,
  FEE_AUTOCHARGE_DEFAULT_SWEEP_CRON,
  FEE_AUTOCHARGE_QUEUE,
  FEE_AUTOCHARGE_SWEEP_QUEUE,
  agentFeeIdempotencyKey,
  feeAgentWalletDebitEnabled,
  feeAutochargeConfig,
  feeAutochargeSweepEnabled,
  parseFeeAutochargeFlag,
} from "./fee-autocharge";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("D6 fee auto-charge flags", () => {
  it("defaults both rollout flags OFF when they are unset", () => {
    delete process.env.FEE_AGENT_WALLET_DEBIT_ENABLED;
    delete process.env.FEE_AUTOCHARGE_SWEEP_ENABLED;

    expect(feeAgentWalletDebitEnabled()).toBe(false);
    expect(feeAutochargeSweepEnabled()).toBe(false);
    expect(feeAutochargeConfig()).toMatchObject({
      walletDebitEnabled: false,
      sweepEnabled: false,
    });
  });

  it("enables a flag only for the exact values true and 1", () => {
    for (const value of ["true", "1"]) {
      expect(parseFeeAutochargeFlag(value)).toBe(true);
    }
    for (const value of ["yes", "TRUE ", " true", "on", "0", "false", "", "garbage"]) {
      expect(parseFeeAutochargeFlag(value)).toBe(false);
    }
  });

  it("reads the two flags independently and fails closed on malformed values", () => {
    process.env.FEE_AGENT_WALLET_DEBIT_ENABLED = "1";
    process.env.FEE_AUTOCHARGE_SWEEP_ENABLED = "yes";

    expect(feeAgentWalletDebitEnabled()).toBe(true);
    expect(feeAutochargeSweepEnabled()).toBe(false);
  });
});

describe("D6 fee auto-charge defaults", () => {
  it("keeps every default and queue/audit contract in this one module", () => {
    delete process.env.FEE_AUTOCHARGE_SWEEP_CRON;
    delete process.env.FEE_AUTOCHARGE_RETRY_LIMIT;
    delete process.env.FEE_AUTOCHARGE_RETRY_DELAY_SECONDS;
    delete process.env.FEE_AUTOCHARGE_PAGE_SIZE;

    expect(feeAutochargeConfig()).toMatchObject({
      sweepCron: "5 * * * *",
      retryLimit: 3,
      retryDelaySeconds: 60,
      pageSize: 500,
    });
    expect(FEE_AUTOCHARGE_DEFAULT_SWEEP_CRON).toBe("5 * * * *");
    expect(FEE_AUTOCHARGE_DEFAULT_RETRY_LIMIT).toBe(3);
    expect(FEE_AUTOCHARGE_DEFAULT_RETRY_DELAY_SECONDS).toBe(60);
    expect(FEE_AUTOCHARGE_DEFAULT_PAGE_SIZE).toBe(500);
    expect(FEE_AUTOCHARGE_QUEUE).toBe("charge-agent-fee");
    expect(FEE_AUTOCHARGE_SWEEP_QUEUE).toBe("sweep-fee-autocharge");
    expect(FEE_AUTOCHARGE_AUDIT_ACTION).toBe("agent_fee_charge");
  });

  it("uses valid positive numeric overrides and rejects invalid ones", () => {
    process.env.FEE_AUTOCHARGE_RETRY_LIMIT = "5";
    process.env.FEE_AUTOCHARGE_RETRY_DELAY_SECONDS = "10";
    process.env.FEE_AUTOCHARGE_PAGE_SIZE = "250";
    process.env.FEE_AUTOCHARGE_SWEEP_CRON = "15 * * * *";

    expect(feeAutochargeConfig()).toMatchObject({
      retryLimit: 5,
      retryDelaySeconds: 10,
      pageSize: 250,
      sweepCron: "15 * * * *",
    });

    process.env.FEE_AUTOCHARGE_RETRY_LIMIT = "-1";
    process.env.FEE_AUTOCHARGE_RETRY_DELAY_SECONDS = "nope";
    process.env.FEE_AUTOCHARGE_PAGE_SIZE = "0";

    expect(feeAutochargeConfig()).toMatchObject({
      retryLimit: 3,
      retryDelaySeconds: 60,
      pageSize: 500,
    });
  });

  it("builds the one deterministic wallet key", () => {
    expect(agentFeeIdempotencyKey("fee-123")).toBe("agent_fee_fee-123");
  });
});

describe("the central environment-variable boundary", () => {
  const flagNames = [
    "FEE_AGENT_WALLET_DEBIT_ENABLED",
    "FEE_AUTOCHARGE_SWEEP_ENABLED",
  ];
  const flagAliases = [
    "FEE_AGENT_WALLET_DEBIT_ENV",
    "FEE_AUTOCHARGE_SWEEP_ENV",
  ];

  function readsForbiddenFlag(source: string): boolean {
    const forbiddenTokens = [...flagNames, ...flagAliases];
    const envAliases = new Set<string>();
    const forbiddenAliases = new Set<string>();

    for (const match of source.matchAll(
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*process\.env\b/g,
    )) {
      envAliases.add(match[1]);
    }
    for (const match of source.matchAll(
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+)/g,
    )) {
      const value = match[2].trim().replace(/^['"]|['"]$/g, "");
      if (forbiddenTokens.includes(value)) forbiddenAliases.add(match[1]);
    }

    for (const token of forbiddenTokens) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (
        new RegExp(`process\\.env\\s*\\.\\s*${escaped}\\b`).test(source) ||
        new RegExp(`process\\.env\\s*\\[\\s*["']${escaped}["']\\s*\\]`).test(source) ||
        new RegExp(`process\\.env\\s*\\[\\s*${escaped}\\s*\\]`).test(source)
      ) {
        return true;
      }
      for (const envAlias of envAliases) {
        const aliasEscaped = envAlias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (
          new RegExp(`${aliasEscaped}\\s*\\.\\s*${escaped}\\b`).test(source) ||
          new RegExp(`${aliasEscaped}\\s*\\[\\s*["']${escaped}["']\\s*\\]`).test(source) ||
          new RegExp(`${aliasEscaped}\\s*\\[\\s*${escaped}\\s*\\]`).test(source)
        ) {
          return true;
        }
      }
    }

    for (const alias of forbiddenAliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (
        new RegExp(`process\\.env\\s*\\[\\s*${escaped}\\s*\\]`).test(source)
      ) {
        return true;
      }
      for (const envAlias of envAliases) {
        const envEscaped = envAlias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (
          new RegExp(`${envEscaped}\\s*\\[\\s*${escaped}\\s*\\]`).test(source)
        ) {
          return true;
        }
      }
    }

    for (const match of source.matchAll(
      /\{([^{}]*)\}\s*=\s*process\.env\b/g,
    )) {
      if (forbiddenTokens.some((token) => match[1].includes(token))) {
        return true;
      }
    }
    return false;
  }

  it("detects direct, destructured, bracketed and aliased flag reads", () => {
    expect(readsForbiddenFlag("process.env.FEE_AGENT_WALLET_DEBIT_ENABLED")).toBe(true);
    expect(readsForbiddenFlag('process.env["FEE_AUTOCHARGE_SWEEP_ENABLED"]')).toBe(true);
    expect(
      readsForbiddenFlag(
        "const { FEE_AGENT_WALLET_DEBIT_ENABLED } = process.env;",
      ),
    ).toBe(true);
    expect(
      readsForbiddenFlag(
        "const env = process.env; env.FEE_AUTOCHARGE_SWEEP_ENABLED;",
      ),
    ).toBe(true);
    expect(
      readsForbiddenFlag(
        "const name = 'FEE_AGENT_WALLET_DEBIT_ENABLED'; process.env[name];",
      ),
    ).toBe(true);
    expect(
      readsForbiddenFlag(
        "const name = FEE_AUTOCHARGE_SWEEP_ENV; process.env[name];",
      ),
    ).toBe(true);
    expect(readsForbiddenFlag("process.env.OTHER_FLAG")).toBe(false);
  });

  it("has no second source reader for either rollout flag", () => {
    const root = path.resolve(process.cwd(), "src");
    const centralModule = path.resolve(root, "domain", "fee-autocharge.ts");
    const offenders: string[] = [];

    function walk(directory: string): void {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          walk(absolute);
          continue;
        }
        if (!/\.(ts|tsx)$/.test(entry.name)) continue;
        if (/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) continue;
        if (absolute === centralModule) continue;
        const source = fs.readFileSync(absolute, "utf8");
        if (readsForbiddenFlag(source)) offenders.push(absolute);
      }
    }

    walk(root);
    expect(offenders).toEqual([]);
  });
});
