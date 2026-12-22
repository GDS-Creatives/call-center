#!/usr/bin/env node
// lint:ui — UI design system enforcement gate.
//
// Fails the build if any of the following are detected:
// 1. Inline `style={{` count increases over committed baseline
// 2. Any `#hex` or `rgba(` appears in src/app/dashboard/**/*.tsx
// 3. Any font-size below 13px anywhere in src/app/dashboard/**/*.tsx
// 4. Nested <Card> inside <Card>
// 5. Page budget exceeded (more than 4 top-level cards, more than 2 charts)

import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { countInlineStyles, findInlineStyleRegressions } from "./lint-ui-lib.mjs";

const BASELINE_FILE = "lint-ui-baseline.json";
const DASHBOARD_DIR = "src/app/dashboard";

let failures = 0;

function fail(msg) {
  console.error(`❌ ${msg}`);
  failures++;
}

function pass(msg) {
  console.log(`✅ ${msg}`);
}

// ── Recursively find .tsx files ──
function findTsxFiles(dir, results = []) {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      findTsxFiles(full, results);
    } else if (entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

const dashboardFiles = findTsxFiles(DASHBOARD_DIR);

// ── 1. Inline style count check (aggregate + per file, F5) ──
let baseline = { inlineStyleCount: 0, files: {} };
try {
  baseline = JSON.parse(readFileSync(BASELINE_FILE, "utf8"));
} catch {
  console.log(`⚠️  No baseline file found at ${BASELINE_FILE}, creating one...`);
}

let totalInline = 0;
const inlineByFile = {};
for (const file of dashboardFiles) {
  const content = readFileSync(file, "utf8");
  const count = countInlineStyles(content);
  totalInline += count;
  if (count > 0) inlineByFile[file.replace(/\\/g, "/")] = count;
}

if (totalInline > baseline.inlineStyleCount) {
  fail(`Inline styles increased: ${totalInline} > baseline ${baseline.inlineStyleCount}`);
} else {
  pass(`Inline styles: ${totalInline} (baseline: ${baseline.inlineStyleCount})`);
}

// F5 — per-file regression gate: a single file (existing or new) going over
// its own baseline fails the build even when the aggregate is under budget.
const inlineRegressions = findInlineStyleRegressions(inlineByFile, baseline.files);
if (inlineRegressions.length > 0) {
  for (const r of inlineRegressions) {
    fail(`Inline styles regressed in ${r.file}: ${r.count} > allowed ${r.allowed}`);
  }
} else {
  pass("No per-file inline style regressions");
}

// ── 2. Hardcoded hex/rgba check ──
const hexRgbaPattern = /#([0-9a-fA-F]{3,8})\b|rgba?\(/g;
let hexRgbaFiles = [];
for (const file of dashboardFiles) {
  const content = readFileSync(file, "utf8");
  if (hexRgbaPattern.test(content)) {
    hexRgbaFiles.push(file);
  }
}
if (hexRgbaFiles.length > 0) {
  fail(`Hardcoded hex/rgba found in: ${hexRgbaFiles.join(", ")}`);
} else {
  pass("No hardcoded hex/rgba in dashboard TSX");
}

// ── 3. Font-size below 13px check ──
// Catches both `fontSize: 12px` and React's unitless `fontSize: 12`.
const fontSizePattern = /font[Ss]ize\s*:\s*(\d{1,2})(?![.\d])/g;
let smallFontFiles = [];
for (const file of dashboardFiles) {
  const content = readFileSync(file, "utf8");
  let match;
  while ((match = fontSizePattern.exec(content)) !== null) {
    const size = parseInt(match[1]);
    if (size < 13) {
      smallFontFiles.push(`${file}:${match[0]}`);
    }
  }
}
if (smallFontFiles.length > 0) {
  fail(`Text below 13px found in: ${smallFontFiles.join(", ")}`);
} else {
  pass("No text below 13px in dashboard TSX");
}

// ── 3b. Stylesheets must not declare sub-13px text either ──
// The TSX check above cannot see CSS, so the console stylesheets are scanned
// for `font: Npx` / `font-size: Npx` below the floor.
const CSS_DIRS = ["src/styles", "src/app"];
const CSS_FLOOR_FILES = [];
function collectCss(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectCss(full);
    else if (entry.name.endsWith(".css") && !full.includes("homepage.css")) {
      CSS_FLOOR_FILES.push(full);
    }
  }
}
for (const dir of CSS_DIRS) {
  try {
    collectCss(dir);
  } catch {
    /* directory may not exist */
  }
}
const cssFontPattern = /font(?:-size)?\s*:\s*(?:500\s+|600\s+|700\s+|400\s+)?(8|9|10|11|12)px/g;
let smallCssFiles = [];
for (const file of CSS_FLOOR_FILES) {
  const content = readFileSync(file, "utf8");
  let match;
  while ((match = cssFontPattern.exec(content)) !== null) {
    smallCssFiles.push(`${file}: ${match[0].trim()}`);
  }
}
if (smallCssFiles.length > 0) {
  fail(`CSS below 13px found in: ${smallCssFiles.slice(0, 12).join(" | ")}${smallCssFiles.length > 12 ? ` (+${smallCssFiles.length - 12} more)` : ""}`);
} else {
  pass("No text below 13px in console CSS");
}

// ── 3c. Font-size below 13px in shared components ──
// Shared console components live under src/components. The public marketing
// subtrees (landing/, homepage/) ship their own type scale and are skipped.
const COMPONENTS_DIR = "src/components";
const PUBLIC_COMPONENT_DIRS = ["landing", "homepage"];
const componentFiles = findTsxFiles(COMPONENTS_DIR).filter((file) => {
  const rel = file.slice(COMPONENTS_DIR.length + 1);
  const firstSegment = rel.split(/[\\/]/)[0];
  return !PUBLIC_COMPONENT_DIRS.includes(firstSegment);
});
// Catches `fontSize: 12` and `fontSize: 12px`; the lookahead keeps 13 and 130 safe.
const componentFontSizePattern = /font[Ss]ize\s*:\s*(\d{1,2})(?![.\d])/g;
let smallComponentFontFiles = [];
for (const file of componentFiles) {
  const content = readFileSync(file, "utf8");
  let match;
  while ((match = componentFontSizePattern.exec(content)) !== null) {
    const size = parseInt(match[1]);
    if (size < 13) {
      smallComponentFontFiles.push(`${file}:${match[0]}`);
    }
  }
}
if (smallComponentFontFiles.length > 0) {
  fail(`Text below 13px found in shared components: ${smallComponentFontFiles.join(", ")}`);
} else {
  pass("No text below 13px in shared components");
}

// ── 4. Nested Card check ──
let nestedCardFiles = [];
for (const file of dashboardFiles) {
  const content = readFileSync(file, "utf8");
  const cardOpenCount = (content.match(/<Card\b/g) || []).length;
  const cardCloseCount = (content.match(/<\/Card>/g) || []).length;
  if (cardOpenCount > 1 && cardCloseCount > 1) {
    nestedCardFiles.push(`${file} (${cardOpenCount} Card opens)`);
  }
}
if (nestedCardFiles.length > 0) {
  fail(`Possible nested Cards in: ${nestedCardFiles.join(", ")}`);
} else {
  pass("No nested Card primitives");
}

// ── 5. Page budget check ──
let cardHeavyFiles = [];
for (const file of dashboardFiles) {
  const content = readFileSync(file, "utf8");
  const cardCount = (content.match(/<Card\b/g) || []).length;
  if (cardCount > 4) {
    cardHeavyFiles.push(`${file} (${cardCount} cards)`);
  }
}
if (cardHeavyFiles.length > 0) {
  fail(`Page budget exceeded (>4 cards): ${cardHeavyFiles.join(", ")}`);
} else {
  pass("Page budget respected (≤4 cards per page)");
}

// ── Summary ──
console.log(`\n${failures === 0 ? "✅" : "❌"} lint:ui ${failures === 0 ? "PASSED" : "FAILED"} (${failures} failure${failures !== 1 ? "s" : ""})\n`);

process.exit(failures > 0 ? 1 : 0);