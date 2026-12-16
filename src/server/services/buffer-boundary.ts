/**
 * THE BUFFER BOUNDARY — one expression, one clock, one comparison.
 *
 * Phase C7 (the atomic buffer-crossing caller-ID charge) has THREE readers of
 * the same question: "has this call crossed its buffer yet?"
 *
 *   1. the charge itself (`buffer-charge.ts`),
 *   2. the worker's safety-net sweep (`findPendingBufferCalls`),
 *   3. the calls list / export column (`repositories/calls.ts`).
 *
 * They used to answer it three different ways — the charge rounded the
 * elapsed time to whole seconds, the sweep used PostgreSQL's `NOW()` and the
 * list truncated the epoch and compared with `>`. A call that ran 30.1s
 * against a 30-second buffer was therefore "not crossed" in two places and
 * "crossed" in the third: the money moved while the list said it had not (or
 * the reverse). ONE fact, TWO readers is the rule for the verdict; the same
 * rule applies to the boundary that PRODUCES it.
 *
 * THE CLOCK
 * ---------
 * The elapsed time is measured by the DATABASE, never by the application
 * server. The app clock and the database clock drift (NTP corrections, a
 * container with a skewed clock, a suspended VM). When the app clock is
 * AHEAD, a call was charged and revealed BEFORE the buffer had really
 * elapsed; when it is BEHIND, the sweep selected the call and the service
 * then concluded it had not crossed — the two disagreed about the same call
 * at the same moment.
 *
 * So the elapsed time is computed IN SQL (`NOW()` is the database's clock)
 * and read back as a value. `NOW()` is the TRANSACTION timestamp, so every
 * statement in one transaction sees the same instant — the comparison is
 * made against one snapshot.
 *
 * THE BOUNDARY
 * ------------
 * `elapsed >= buffer_seconds` — the buffer HAS crossed AT the boundary. A
 * call that ran exactly 30.000s against a 30-second buffer has crossed it.
 * The comparison is `>=` everywhere, and the elapsed time keeps its
 * FRACTIONAL seconds (29.9s is before the buffer, 30.1s is after it).
 *
 * This module has NO imports on purpose: it is shared by the service layer
 * AND by the repository layer, so it must not sit in either of them (an
 * import cycle here would evaluate the SQL at module-init time).
 */

/** The campaign buffer used when the campaign row has none (seconds). */
export const DEFAULT_BUFFER_SECONDS = 30;

/**
 * The elapsed connected time in FRACTIONAL seconds, measured by the
 * DATABASE clock.
 *
 * `COALESCE(c.ended_at, NOW())` is the whole trick:
 *
 *   - an ENDED call is measured to `ended_at` — deterministic, the same
 *     number every time it is read, so a failed settle can be retried and
 *     still reach the same verdict;
 *   - a LIVE call is measured to `NOW()` — the database's current instant.
 *
 * The alias is `c` (app.calls) and `camp` (app.campaigns) — the aliases the
 * service, the sweep and the calls list all use.
 */
export const CONNECTED_ELAPSED_SECONDS_SQL =
  "EXTRACT(EPOCH FROM (COALESCE(c.ended_at, NOW()) - c.connected_at))";

/**
 * THE buffer boundary: the buffer HAS crossed when the elapsed connected
 * time is AT LEAST the campaign's buffer.
 *
 * `COALESCE(..., 0)` on the left keeps a call that never connected on the
 * "not crossed" side; `COALESCE(..., 30)` on the right keeps a call whose
 * campaign row is missing on the default buffer (the same fallback the
 * charge uses).
 */
export const BUFFER_CROSSED_SQL =
  `(COALESCE(${CONNECTED_ELAPSED_SECONDS_SQL}, 0) >= COALESCE(camp.buffer_seconds, ${DEFAULT_BUFFER_SECONDS}))`;
