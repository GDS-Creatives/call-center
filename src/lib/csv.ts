export function toCsv<T extends Record<string, unknown>>(
  rows: T[],
  columns: { key: keyof T; label: string }[],
): string {
  const header = columns.map((c) => escapeCsv(c.label)).join(",");
  const body = rows.map((row) =>
    columns.map((c) => escapeCsv(csvCell(row[c.key]))).join(","),
  );
  return [header, ...body].join("\r\n");
}

/**
 * A cell that starts with `=`, `+`, `-` or `@` is executed as a FORMULA by
 * Excel and Google Sheets when the CSV is opened. A money export is exactly
 * the file an admin opens in Excel, and cells such as a free-text reason, an
 * agency name or a provider reference can carry text an outsider influenced
 * — so a formula in one of those cells would run on the admin's machine.
 *
 * Numbers are deliberately left alone: a negative cents value is data, not a
 * formula, and quoting it would turn a money column into text. The same goes
 * for a FORMATTED amount such as "-$5.00", which is data even though it
 * starts with a minus.
 */
function csvCell(value: unknown): string {
  if (typeof value === "number") return String(value);
  const text = value === null || value === undefined ? "" : String(value);
  if (!isFormulaText(text)) return text;
  return `'${text}`;
}

/**
 * A cell is only dangerous if what follows the leading character looks like
 * something a spreadsheet would evaluate. A plain amount ("-1600", "-$5.00",
 * "-1,200.50") is data; "-A1" or "-2+cmd|'/c calc'!A0" is a formula.
 */
function isFormulaText(text: string): boolean {
  // Leading whitespace and a BOM are stripped before the test — Excel ignores
  // them — but the ORIGINAL text is what gets quoted.
  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  if (!trimmed) return false;

  const first = trimmed[0];
  if (first === "=" || first === "+" || first === "@" || first === "\t" || first === "\r") {
    return true;
  }
  if (first !== "-") return false;

  const rest = trimmed.slice(1).replace(/[$,\s]/g, "");
  return !/^\d+(\.\d+)?$/.test(rest);
}

function escapeCsv(val: string): string {
  if (val.includes(",") || val.includes('"') || val.includes("\n") || val.includes("\r")) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}
