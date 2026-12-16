import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const skipDirs = new Set([
  "node_modules", ".git", ".next", "graphify-out", "dist", "build", ".design-work",
]);

// ── Tombstone detection ────────────────────────────────────────────────────
// A reference to a file that does NOT exist is still legitimate when the doc is
// deliberately mentioning a deleted / removed / not-yet-created file. Two shapes:
//
//  1. Line-level — the sentence itself says the file is gone.
//  2. Section-level — the line sits under a "Removed / Deleted / Superseded"
//     heading. The section ends at the next heading (or standalone bold label),
//     so a ledger can never silently swallow the rest of the file.

const TOMBSTONE_LINE =
  /\b(deleted|removed|superseded|obsolete|absent today|to be written|not yet|was archived|no longer exists|never existed|non-existent|pointed at|replaced by)\b/i;

const TOMBSTONE_HEADING =
  /^#{1,6}\s.*\b(removed|deleted|superseded|stale workplans deleted|documentation cleanup)\b/i;

// Any heading, or a standalone bold label used as a pseudo-heading, ends a section.
const PSEUDO_HEADING = /^\*\*[^*\n]+\*\*:?\s*$/;

const REF_RE =
  /`([^`\n]*?\.(?:md|txt|ts|tsx|js|json|sql|css))`|\]\(([^)\n]+?)\)|(^|\s)((?:docs|src|scripts|supabase)\/[A-Za-z0-9_./-]+)/g;

const CANDIDATE_BASES = [
  root,
  null, // resolved against the containing file's directory at call time
  path.join(root, "docs"),
  path.join(root, "src", "app", "dashboard"),
];

function exists(ref, fileDir) {
  const bases = fileDir ? [...CANDIDATE_BASES, fileDir] : CANDIDATE_BASES;
  return bases.some((b) => b && fs.existsSync(path.join(b, ref)));
}

/**
 * Scan one document's text.
 * @returns {{ refs: string[], ledgerLines: number }}
 */
function scanDocument(text, fileDir) {
  const refs = [];
  let inLedger = false;
  let ledgerLines = 0;
  const lines = text.split(/\r?\n/);

  lines.forEach((line) => {
    if (/^#{1,6}\s/.test(line)) {
      inLedger = TOMBSTONE_HEADING.test(line);
    } else if (/^\*\*[^*\n]+\*\*:?\s*$/.test(line)) {
      // a standalone bold label acts as a pseudo-heading: "**Deleted (3):**"
      // opens a ledger, "**Active plan docs:**" closes it.
      inLedger = TOMBSTONE_LINE.test(line);
    }
    if (inLedger) { ledgerLines++; return; }
    if (TOMBSTONE_LINE.test(line)) { ledgerLines++; return; }

    REF_RE.lastIndex = 0;
    let m;
    while ((m = REF_RE.exec(line)) !== null) {
      const ref = (m[1] || m[2] || m[3] || "").trim();
      if (!ref) continue;
      if (/^https?:/i.test(ref)) continue;
      if (/[*?{}[\]]/.test(ref)) continue; // glob / brace patterns are not paths
      if (
        !/^(docs|src|scripts|supabase)\//.test(ref) &&
        !/^[A-Za-z0-9_.-]+\.(md|txt)$/.test(ref)
      ) continue;
      if (!exists(ref, fileDir)) refs.push(ref);
    }
  });

  return { refs, ledgerLines };
}

// ── Self-test ──────────────────────────────────────────────────────────────
// A gate that cannot fail is not a gate. Verify the scanner detects a real
// broken link and correctly excuses tombstones.
function selfTest() {
  const cases = [
    {
      name: "detects a broken reference on a plain line",
      text: "See `docs/definitely-not-here.md` for details.",
      expect: 1,
    },
    {
      name: "detects a broken reference after a ledger section closes",
      text: [
        "## Removed 2026-12-10",
        "- `docs/gone.md` was deleted",
        "",
        "## Active plan docs",
        "See `docs/also-not-here.md`.",
      ].join("\n"),
      expect: 1,
    },
    {
      name: "does not flag a deleted file named in the sentence",
      text: "The old `docs/removed-thing.md` was deleted.",
      expect: 0,
    },
    {
      name: "does not flag files inside a ledger section",
      text: [
        "## Stale Workplans Deleted",
        "- `docs/one.md` — superseded",
        "- `docs/two.md` — removed",
      ].join("\n"),
      expect: 0,
    },
    {
      name: "does not flag files under a bold Deleted label",
      text: [
        "## 11. Documentation cleanup",
        "",
        "**Deleted (3):**",
        "- `docs/gone-one.md` — a duplicate",
        "- `docs/gone-two.md` — another duplicate",
      ].join("\n"),
      expect: 0,
    },
    {
      name: "flags a broken ref after a bold Deleted label closes",
      text: [
        "## 11. Documentation cleanup",
        "",
        "**Deleted (3):**",
        "- `docs/gone-one.md` — a duplicate",
        "",
        "**Still active:**",
        "- `docs/not-here.md` — a live reference",
      ].join("\n"),
      expect: 1,
    },
    {
      name: "does not flag an existing file",
      text: "See `docs/WORKPLAN.md`.",
      expect: 0,
    },
    {
      name: "ignores glob patterns",
      text: "Match `src/app/dashboard/**/*.tsx`.",
      expect: 0,
    },
  ];

  let failed = 0;
  for (const c of cases) {
    const got = scanDocument(c.text, path.join(root, "docs")).refs.length;
    const ok = got === c.expect;
    if (!ok) failed++;
    console.log(`${ok ? "  ok  " : "  FAIL"} ${c.name} (expected ${c.expect}, got ${got})`);
  }
  if (failed > 0) {
    console.log(`docs audit SELF-TEST FAILED — ${failed} case(s) wrong`);
    process.exit(1);
  }
  console.log(`docs audit SELF-TEST PASSED — ${cases.length} cases`);
  process.exit(0);
}

if (process.argv.includes("--self-test")) selfTest();

// ── Audit ──────────────────────────────────────────────────────────────────
const mdFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (path.extname(e.name).toLowerCase() === ".md") mdFiles.push(p);
  }
})(root);

const problems = [];
let ledgerTotal = 0;
for (const f of mdFiles) {
  const { refs, ledgerLines } = scanDocument(fs.readFileSync(f, "utf8"), path.dirname(f));
  ledgerTotal += ledgerLines;
  const rel = path.relative(root, f);
  refs.forEach((r, i) => problems.push(`${rel}: ${r}`));
}

if (problems.length === 0) {
  console.log(
    `docs audit PASS — ${mdFiles.length} markdown files, 0 broken references ` +
      `(${ledgerTotal} tombstone line(s) skipped)`,
  );
  process.exit(0);
}
console.log(
  `docs audit FAIL — ${problems.length} broken reference(s) in ${mdFiles.length} markdown files ` +
    `(${ledgerTotal} tombstone line(s) skipped):`,
);
for (const p of problems) console.log("  " + p);
process.exit(1);
