/**
 * Caller-number presentation for viewers who are NOT yet entitled to the
 * full number.
 *
 * The platform stores the last four digits of the caller number in a
 * dedicated searchable column (`calls.caller_number_last4`). That is safe to
 * show before the campaign buffer has crossed: it identifies the call
 * without identifying the caller, and it is the masked shape the client
 * asked for in the Calls Hub wireframe ("+1 555 ••• 42").
 *
 * It is NOT the unkeyed `from_hash` (trivially brute-forceable for US
 * numbers) and never the raw number. Only `caller_number` — returned by the
 * API once the reveal rules allow it — may be rendered in full.
 */

/**
 * Mask a caller number to `+1 ••• ••• 42`.
 *
 * Returns null when there is no usable last-four metadata, so the caller can
 * fall back to an explicit "Locked" state rather than showing a partial or
 * misleading value.
 */
export function maskCallerNumber(last4: string | null | undefined): string | null {
  if (!last4) return null;
  const digits = String(last4).replace(/\D/g, "");
  if (digits.length !== 4) return null;
  return `+1 ••• ••• ${digits}`;
}
