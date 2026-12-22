import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["src/app/dashboard", "src/components"];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      walk(path, out);
    } else if (path.endsWith(".tsx") && !path.endsWith(".test.tsx")) {
      out.push(path);
    }
  }
  return out;
}

// F3 — bare empty-state copy is banned in dashboard/component TSX. Every
// empty surface uses the shared EmptyState (icon + title + copy + CTA slot).
const BANNED: RegExp[] = [
  /No data found/i,
  /No data yet/i,
  />\s*No data\s*</i,
  /"No data"/,
  /No results found/i,
];

describe("F3 empty-state copy guard", () => {
  it("has no bare 'No data' strings in dashboard or shared components", () => {
    const offenders: string[] = [];
    for (const file of ROOTS.flatMap((root) => walk(root))) {
      const source = readFileSync(file, "utf8");
      for (const pattern of BANNED) {
        if (pattern.test(source)) offenders.push(`${file} matched ${pattern}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("DataTable defaults to the shared EmptyState with an icon, title and CTA slot", () => {
    const source = readFileSync("src/components/data-table.tsx", "utf8");
    expect(source).toContain("<EmptyState");
    expect(source).toContain("emptyTitle = ");
    expect(source).toContain("emptyIcon = ");
    expect(source).toContain("action={emptyAction}");
  });

  it("reports-charts renders EmptyState for each empty chart", () => {
    const source = readFileSync("src/components/reports-charts.tsx", "utf8");
    expect(source.match(/<EmptyState/g)?.length).toBe(4);
    expect(source).not.toContain("No data yet");
  });
});
