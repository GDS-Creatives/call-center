// Pure helpers for scripts/lint-ui.mjs so the per-file gate is unit-testable.

/** Counts React inline style attributes (`style={{ ... }}`) in TSX source. */
export function countInlineStyles(tsxContent) {
  const matches = tsxContent.match(/style=\{\{/g);
  return matches ? matches.length : 0;
}

/**
 * F5 — per-file regression check.
 * Every dashboard TSX file is allowed at most its committed baseline count.
 * Files absent from the baseline map are allowed zero inline styles, so a new
 * file (or a new inline style in a swept file) fails immediately.
 *
 * @param {Record<string, number>} countsByFile
 * @param {Record<string, number> | undefined} baselineFiles
 * @returns {{ file: string, count: number, allowed: number }[]}
 */
export function findInlineStyleRegressions(countsByFile, baselineFiles) {
  const baseline = baselineFiles ?? {};
  const regressions = [];
  for (const [file, count] of Object.entries(countsByFile)) {
    const allowed = Object.prototype.hasOwnProperty.call(baseline, file) ? baseline[file] : 0;
    if (count > allowed) regressions.push({ file, count, allowed });
  }
  return regressions;
}
