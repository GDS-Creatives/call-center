import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("migration 0097 checkout IP evidence", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase", "migrations", "0097_payments_checkout_ip.sql"),
    "utf8",
  );

  it("adds the three checkout-IP columns idempotently", () => {
    expect(sql).toContain("add column if not exists ip_address inet");
    expect(sql).toContain("add column if not exists ip_source text");
    expect(sql).toContain("add column if not exists ip_trusted boolean not null default false");
  });

  it("makes the captured checkout evidence immutable", () => {
    expect(sql).toContain("create or replace function app.payments_checkout_ip_immutable()");
    expect(sql).toContain("before update on app.payments");
    expect(sql).toContain("new.ip_address is distinct from old.ip_address");
    expect(sql).toContain("new.ip_source is distinct from old.ip_source");
    expect(sql).toContain("new.ip_trusted is distinct from old.ip_trusted");
  });

  it("keeps the remaining Phase G migration numbers reserved without renumbering E3", () => {
    const checker = readFileSync(join(process.cwd(), "scripts", "check-migrations.cjs"), "utf8");
    expect(checker).toContain('"0094"');
    expect(checker).not.toContain('"0095"'); // G4 shipped 0095 on 2026-12-25
    expect(checker).toContain('"0096"');
  });
});
