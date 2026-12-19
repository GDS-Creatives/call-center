/**
 * Public copyright line. The year is derived at render time so a hardcoded
 * "© 2025" can never go stale again (it shipped on the public footer while
 * the site was in 2026).
 */
export function copyrightYear(now: Date = new Date()): number {
  return now.getFullYear();
}

export function copyrightLine(year: number = copyrightYear()): string {
  return `© ${year} Coverage Calls. All rights reserved.`;
}
