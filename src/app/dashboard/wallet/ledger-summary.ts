/**
 * Net-movement summary maths + view strings for the agency Ledger page
 * (/dashboard/wallet).
 *
 * The summary request used to be a fire-and-forget fetch whose failures were
 * swallowed: on any non-OK response (or network error) the state stayed
 * `null`, so the "Net Movement" card sat at "—" / "Loading…" forever. The
 * state is now explicit — loading only while a request is actually in flight,
 * and an honest "unavailable" once it has failed.
 */

export interface LedgerSummary {
  inCents: number;
  outCents: number;
  total: number;
  fetched: number;
}

export type LedgerSummaryState =
  | { status: "loading" }
  | { status: "ready"; summary: LedgerSummary }
  | { status: "error" };

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** Aggregate the fetched ledger rows into in / out totals. */
export function summarizeLedgerEntries(
  entries: readonly { amount_cents: number }[],
  total: number,
): LedgerSummary {
  // pg returns BIGINT columns as strings in JSON; `+=` on a string
  // concatenates ("200" + "123" + "1000" -> 2001231000) and blows the
  // totals up by millions. Coerce every row to cents before summing.
  let inCents = 0;
  let outCents = 0;
  for (const e of entries) {
    const cents = Number(e.amount_cents);
    if (!Number.isFinite(cents)) continue;
    if (cents > 0) inCents += cents;
    else outCents += Math.abs(cents);
  }
  return { inCents, outCents, total, fetched: entries.length };
}

export interface LedgerSummaryView {
  moneyIn: string;
  moneyOut: string;
  net: string;
  foot: string;
}

/** What the three movement cards + the Net Movement foot show for a state. */
export function ledgerSummaryView(state: LedgerSummaryState): LedgerSummaryView {
  if (state.status === "ready") {
    const s = state.summary;
    return {
      moneyIn: `+${formatCents(s.inCents)}`,
      moneyOut: `−${formatCents(s.outCents)}`,
      net: formatCents(s.inCents - s.outCents),
      foot: `Last ${s.fetched} of ${s.total} entries`,
    };
  }
  if (state.status === "error") {
    return {
      moneyIn: "—",
      moneyOut: "—",
      net: "—",
      foot: "Summary unavailable",
    };
  }
  return { moneyIn: "—", moneyOut: "—", net: "—", foot: "Loading…" };
}
