import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// Plain ESM helper shared with scripts/lint-ui.mjs (typed via allowJs).
import { countInlineStyles, findInlineStyleRegressions } from "../../scripts/lint-ui-lib.mjs";

describe("F5 lint:ui per-file gate", () => {
  it("counts inline style attributes", () => {
    expect(countInlineStyles(`<div style={{ color: "red" }} /><i style={{ width: 1 }} />`)).toBe(2);
    expect(countInlineStyles(`<div className="x" />`)).toBe(0);
  });

  it("fails a per-file regression when a file exceeds its own baseline", () => {
    const regressions = findInlineStyleRegressions(
      { "src/app/dashboard/layout.tsx": 11, "src/app/dashboard/admin/page.tsx": 0 },
      { "src/app/dashboard/layout.tsx": 10, "src/app/dashboard/admin/page.tsx": 0 },
    );
    expect(regressions).toEqual([
      { file: "src/app/dashboard/layout.tsx", count: 11, allowed: 10 },
    ]);
  });

  it("fails any inline style in a file absent from the baseline (new files allowed zero)", () => {
    const regressions = findInlineStyleRegressions(
      { "src/app/dashboard/brand-new.tsx": 1 },
      { "src/app/dashboard/admin/page.tsx": 0 },
    );
    expect(regressions).toEqual([
      { file: "src/app/dashboard/brand-new.tsx", count: 1, allowed: 0 },
    ]);
  });

  it("passes when every file stays at or under its per-file baseline", () => {
    expect(
      findInlineStyleRegressions(
        { "src/app/dashboard/layout.tsx": 10, "src/app/dashboard/admin/page.tsx": 0 },
        { "src/app/dashboard/layout.tsx": 10, "src/app/dashboard/admin/page.tsx": 0 },
      ),
    ).toEqual([]);
  });

  it("the committed repo stays under the per-file baseline", () => {
    const baseline = JSON.parse(readFileSync("lint-ui-baseline.json", "utf8")) as {
      inlineStyleCount: number;
      files: Record<string, number>;
    };
    const counts: Record<string, number> = {};
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((entry) => {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) return walk(full);
        return entry.endsWith(".tsx") ? [full] : [];
      });
    for (const file of walk("src/app/dashboard")) {
      const count = countInlineStyles(readFileSync(file, "utf8")) as number;
      if (count > 0) counts[file.replace(/\\/g, "/")] = count;
    }
    expect(findInlineStyleRegressions(counts, baseline.files)).toEqual([]);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(
      baseline.inlineStyleCount,
    );
  });
});
