/**
 * Parsing for the bulk admin credit CSV (Phase D3).
 *
 * PURE — no database, no I/O. The format is deliberately explicit: the
 * admin has to be able to read the first row of the file and know exactly
 * what it will do.
 *
 *   kind,target,amount,direction,reason
 *   agent,AG-0002,250.00,credit,Goodwill credit
 *   agency,AC-0001,100,,Move funds to the agency
 *   agent,7f3c…-uuid,-25.50,,Correction
 *
 *   kind      OPTIONAL — but REQUIRED for any target that is not an
 *             `AG-`/`AC-` display code. `agent` or `agency` (alias:
 *             `type`). A code prefix is unambiguous and is inferred; a
 *             slug, a name, a uuid or an email is NOT, so the file has to
 *             say which wallet it means.
 *   target    REQUIRED. The agent's display code / email / uuid, or the
 *             agency's display code / slug / name / uuid.
 *   amount    REQUIRED. A decimal amount in dollars (`250`, `250.00`,
 *             `250.5`). Converted to CENTS. A negative amount is a debit.
 *   direction OPTIONAL. `credit` or `debit` — overrides the sign of the
 *             amount. `debit` makes the amount positive and negates it.
 *   reason    OPTIONAL. Free text stored with the ledger entry and in the
 *             audit trail. It is what the platform reads back when someone
 *             asks "why was this wallet changed?".
 *
 * Money is parsed as a DECIMAL STRING into integer cents — never through a
 * float. `0.1 + 0.2` must never decide how much money an agent gets.
 */

export type CreditKind = "agent" | "agency";
export type CreditDirection = "credit" | "debit";

export interface ParsedCreditRow {
  /** 1-based line number in the source file (the header is line 1). */
  line: number;
  kind: CreditKind;
  target: string;
  /** Signed: positive credits the pot, negative debits it. */
  amountCents: number;
  reason: string | null;
}

export interface CreditCsvError {
  line: number;
  message: string;
}

export interface CreditCsvResult {
  rows: ParsedCreditRow[];
  errors: CreditCsvError[];
  /** A stable, ORDER-INDEPENDENT fingerprint of the parsed content — the
   *  bulk import uses it to recognise "these exact adjustments were already
   *  applied" even when the admin reorders the rows before re-uploading. */
  fingerprint: string;
}

const MAX_ROWS = 500;
const MAX_REASON_LENGTH = 240;

/** Header aliases, so a file exported from a spreadsheet still works. */
const KIND_HEADERS = ["kind", "type", "target_type", "account_type"];
const TARGET_HEADERS = ["target", "code", "id", "identifier", "agent", "agent_code", "agency", "agency_code"];
const AMOUNT_HEADERS = ["amount", "amount_usd", "amount_dollars", "value", "credit", "debit"];
const DIRECTION_HEADERS = ["direction", "type_of", "operation"];
const REASON_HEADERS = ["reason", "note", "notes", "memo", "description", "comment"];

/**
 * Parse a dollar amount into integer cents. Rejects anything that is not a
 * plain decimal number — no thousands separators, no currency symbols, no
 * scientific notation, no negative-zero weirdness.
 *
 * A TRAILING COMMA IS NOT TOLERATED. "50," is not a number: a parser that
 * accepts it silently turns a typo into a movement of a different size than
 * the admin read. The leading "$" is still accepted, because a spreadsheet
 * export carries it and it changes nothing about the amount.
 */
export function parseAmountToCents(raw: string): number | null {
  const text = raw.trim().replace(/^\$/, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return null;
  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const [whole, frac = ""] = unsigned.split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

interface CsvRecord {
  /** The decoded fields, with surrounding whitespace removed. */
  fields: string[];
  /** 1-based physical line where this record starts. */
  line: number;
  /** The source record, including its record delimiter, for blank-line checks. */
  raw: string;
}

interface CsvParseResult {
  records: CsvRecord[];
  errors: CreditCsvError[];
}

/**
 * Parse CSV records without relying on physical lines as record boundaries.
 *
 * Quoted fields may contain commas, doubled quotes, LF, or CRLF. A malformed
 * quote fails the whole file: a CSV structure error must never make the
 * parser guess where the next money movement starts.
 */
function parseCsvRecords(text: string): CsvParseResult {
  const records: CsvRecord[] = [];
  const errors: CreditCsvError[] = [];
  let index = 0;
  let line = 1;

  while (index < text.length) {
    const recordStart = index;
    const recordLine = line;
    const fields: string[] = [];
    let current = "";
    let state: "field-start" | "unquoted" | "quoted" | "after-quote" = "field-start";
    let recordEnded = false;

    while (index < text.length) {
      const ch = text[index];

      if (state === "quoted") {
        if (ch === '"') {
          if (text[index + 1] === '"') {
            current += '"';
            index += 2;
            continue;
          }
          state = "after-quote";
          index++;
          continue;
        }
        if (ch === "\r" || ch === "\n") {
          // Preserve the exact newline sequence inside the quoted value.
          if (ch === "\r" && text[index + 1] === "\n") {
            current += "\r\n";
            index += 2;
          } else {
            current += ch;
            index++;
          }
          line++;
          continue;
        }
        current += ch;
        index++;
        continue;
      }

      if (state === "after-quote") {
        if (ch === ",") {
          fields.push(current.trim());
          current = "";
          state = "field-start";
          index++;
          continue;
        }
        if (ch === "\r" || ch === "\n") {
          fields.push(current.trim());
          if (ch === "\r" && text[index + 1] === "\n") index += 2;
          else index++;
          line++;
          records.push({ fields, line: recordLine, raw: text.slice(recordStart, index) });
          recordEnded = true;
          break;
        }
        // Spreadsheet exports sometimes put harmless spaces after a closing
        // quote. Anything else is trailing garbage and is rejected.
        if (ch === " " || ch === "\t") {
          index++;
          continue;
        }
        errors.push({
          line: recordLine,
          message: `Unexpected text after a closing quote near column ${fields.length + 1}.`,
        });
        return { records: [], errors };
      }

      if (ch === ",") {
        fields.push(current.trim());
        current = "";
        state = "field-start";
        index++;
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        fields.push(current.trim());
        if (ch === "\r" && text[index + 1] === "\n") index += 2;
        else index++;
        line++;
        records.push({ fields, line: recordLine, raw: text.slice(recordStart, index) });
        recordEnded = true;
        break;
      }
      if (ch === '"') {
        if (state === "field-start" || current.trim() === "") {
          // Leading spaces before an opening quote are not part of the value.
          current = "";
          state = "quoted";
          index++;
          continue;
        }
        errors.push({
          line: recordLine,
          message: `Unexpected quote inside an unquoted field near column ${fields.length + 1}.`,
        });
        return { records: [], errors };
      }

      current += ch;
      state = "unquoted";
      index++;
    }

    if (!recordEnded) {
      if (state === "quoted") {
        errors.push({
          line: recordLine,
          message: "Unterminated quoted field — the closing quote is missing.",
        });
        return { records: [], errors };
      }
      fields.push(current.trim());
      records.push({ fields, line: recordLine, raw: text.slice(recordStart, index) });
    }
  }

  return { records, errors };
}

/**
 * Split one CSV record, honouring double-quoted fields and "" escapes.
 *
 * This helper keeps its historical string-array return shape. Malformed CSV
 * now throws instead of silently returning a partial row; `parseCreditCsv`
 * uses the record parser directly so it can return structured errors.
 */
export function splitCsvLine(line: string): string[] {
  if (line.length === 0) return [""];
  const parsed = parseCsvRecords(line);
  if (parsed.errors.length > 0) throw new Error(parsed.errors[0].message);
  if (parsed.records.length !== 1) throw new Error("Expected one CSV record.");
  return parsed.records[0].fields;
}

function normaliseHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s_-]+/g, "_");
}

function findColumn(headers: string[], candidates: string[]): number {
  for (const candidate of candidates) {
    const index = headers.indexOf(candidate);
    if (index !== -1) return index;
  }
  return -1;
}

/**
 * A stable, ORDER-INDEPENDENT fingerprint of the parsed rows.
 *
 * It is derived from the row CONTENT (not the raw bytes and not the row
 * order), so the same spreadsheet saved twice — with the same values, in any
 * order — produces the same fingerprint. The bulk import uses it to warn
 * (and, with an explicit confirmation, to allow) a repeated import.
 */
export function fingerprintRows(rows: ParsedCreditRow[]): string {
  const canonical = rows
    .map((r) => rowContent(r))
    .sort()
    // The row content is length-prefixed too: a reason may contain a
    // newline, so the rows themselves must not be joined with a separator
    // that can appear inside a row.
    .map((content) => `${content.length}:${content}`)
    .join("");
  return sha256Hex(canonical);
}

/**
 * The canonical content of one row — everything except its position in the
 * file. Two rows with the same content are interchangeable.
 *
 * EVERY FIELD IS LENGTH-PREFIXED. Joining the fields with a separator that
 * can appear inside a field is ambiguous: the target "x|50" and the target
 * "x" with the reason "50" produce the same joined string, so two DIFFERENT
 * adjustments would share one idempotency key — and the second import would
 * be refused as a duplicate. With the length prefix the two are different
 * strings, and therefore different keys.
 */
export function rowContent(row: ParsedCreditRow): string {
  return (
    canonicalField(row.kind) +
    canonicalField(row.target.toLowerCase()) +
    canonicalField(String(row.amountCents)) +
    canonicalField(row.reason ?? "")
  );
}

/** One canonical field: its length in characters, then the value itself. */
function canonicalField(value: string): string {
  return `${value.length}:${value}`;
}

// ---------------------------------------------------------------------------
// SHA-256 — dependency-free, browser-safe
// ---------------------------------------------------------------------------

/**
 * The SHA-256 round constants (the first 32 bits of the fractional parts of
 * the cube roots of the first 64 primes).
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** The SHA-256 initial hash values (the first 32 bits of the square roots of
 *  the first 8 primes). */
const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotr(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

/** The UTF-8 bytes of a string (surrogate pairs included). */
function utf8Bytes(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = (code - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

/**
 * SHA-256, implemented here so this module stays browser-safe.
 *
 * `node:crypto` cannot be imported: the Credits screen imports this module
 * for its pre-flight preview, and a Node-only import breaks the browser
 * bundle. The hash has to be a real SHA-256 (not FNV-1a 64): the batch id
 * and the row keys decide whether an import is a duplicate, so a weak 64-bit
 * hash can make two DIFFERENT files look identical and block a legitimate
 * import with a false 409.
 */
export function sha256Hex(message: string): string {
  const bytes = utf8Bytes(message);
  const bitLength = bytes.length * 8;
  // The padded length is the next multiple of 64 that leaves room for the
  // 0x80 marker and the 64-bit length.
  const paddedLength = (Math.floor((bytes.length + 8) / 64) + 1) * 64;
  const block = new Uint8Array(paddedLength);
  block.set(bytes);
  block[bytes.length] = 0x80;

  const view = new DataView(block.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const h = SHA256_INIT.slice();
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  let hex = "";
  for (const value of h) hex += value.toString(16).padStart(8, "0");
  return hex;
}

/**
 * A batch id for one uploaded file — the hash of its RAW bytes.
 *
 * The bulk import folds this into every idempotency key, so uploading the
 * very same file twice can never credit a wallet twice, while a DIFFERENT
 * file (even one with the same rows, e.g. with a different reason) is a
 * different batch and is applied normally.
 *
 * Pure on purpose — this module is imported by client code for the
 * pre-flight preview, so it must not pull in `node:crypto`.
 */
export function fileBatchId(text: string): string {
  return sha256Hex(text);
}

/**
 * A stable key per row, derived from its CONTENT and its occurrence number
 * among identical rows.
 *
 * Two rows in the same file with the same content are two separate
 * adjustments (the admin means "$50 twice"), so they get different keys
 * (`…#1`, `…#2`). Reordering the file cannot change the key of a row —
 * only the order of IDENTICAL rows can, and identical rows are
 * interchangeable, so the SET of keys is stable.
 *
 * The bulk import builds its idempotency keys from these, so re-uploading
 * the same file can never double-credit a wallet.
 */
export function assignRowKeys(rows: ParsedCreditRow[]): Array<ParsedCreditRow & { key: string }> {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const contentHash = sha256Hex(rowContent(row));
    const occurrence = (seen.get(contentHash) ?? 0) + 1;
    seen.set(contentHash, occurrence);
    return { ...row, key: `${contentHash}#${occurrence}` };
  });
}

export function parseCreditCsv(text: string): CreditCsvResult {
  const errors: CreditCsvError[] = [];
  const rows: ParsedCreditRow[] = [];

  // Strip a UTF-8 BOM (Excel writes one). Do not normalise line endings:
  // newlines inside a quoted reason are part of its value and are preserved.
  const parsedCsv = parseCsvRecords(text.replace(/^\uFEFF/, ""));
  if (parsedCsv.errors.length > 0) {
    return { rows, errors: parsedCsv.errors, fingerprint: fingerprintRows(rows) };
  }

  const records = parsedCsv.records;
  let headerIndex = -1;
  let headers: string[] = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record.raw.trim()) continue;
    headerIndex = i;
    headers = record.fields.map(normaliseHeader);
    break;
  }

  if (headerIndex === -1) {
    return {
      rows,
      errors: [{ line: 1, message: "The file is empty." }],
      fingerprint: fingerprintRows(rows),
    };
  }

  const kindCol = findColumn(headers, KIND_HEADERS);
  const targetCol = findColumn(headers, TARGET_HEADERS);
  const amountCol = findColumn(headers, AMOUNT_HEADERS);
  const directionCol = findColumn(headers, DIRECTION_HEADERS);
  const reasonCol = findColumn(headers, REASON_HEADERS);

  if (amountCol === -1 || targetCol === -1) {
    return {
      rows,
      errors: [
        {
          line: records[headerIndex].line,
          message:
            "The header row must contain at least `target` and `amount` columns " +
            `(found: ${headers.filter(Boolean).join(", ") || "none"}).`,
        },
      ],
      fingerprint: fingerprintRows(rows),
    };
  }

  const optionalColumns = new Set([kindCol, directionCol, reasonCol].filter((index) => index !== -1));
  const requiredCellCount = Math.max(targetCol, amountCol) + 1;

  for (let i = headerIndex + 1; i < records.length; i++) {
    const record = records[i];
    if (!record.raw.trim()) continue;
    const lineNumber = record.line;

    if (rows.length + errors.length >= MAX_ROWS) {
      errors.push({
        line: lineNumber,
        message: `Too many rows — one import may contain at most ${MAX_ROWS} entries.`,
      });
      break;
    }

    const cells = record.fields;
    if (cells.length > headers.length) {
      errors.push({
        line: lineNumber,
        message:
          `Expected ${headers.length} columns but found ${cells.length} — ` +
          "surplus columns are not allowed.",
      });
      continue;
    }
    if (cells.length < requiredCellCount) {
      errors.push({
        line: lineNumber,
        message:
          `Expected at least ${requiredCellCount} columns but found ${cells.length} — ` +
          "`target` and `amount` are required.",
      });
      continue;
    }
    if (cells.length < headers.length) {
      const missingColumnsAreOptional = Array.from(
        { length: headers.length - cells.length },
        (_, offset) => cells.length + offset,
      ).every((column) => optionalColumns.has(column));
      if (!missingColumnsAreOptional) {
        errors.push({
          line: lineNumber,
          message: `Expected ${headers.length} columns but found ${cells.length}.`,
        });
        continue;
      }
    }

    const target = (cells[targetCol] ?? "").trim();
    const amountRaw = (cells[amountCol] ?? "").trim();

    if (!target) {
      errors.push({ line: lineNumber, message: "The `target` column is empty." });
      continue;
    }

    let kind: CreditKind;
    const kindRaw = kindCol === -1 ? "" : (cells[kindCol] ?? "").trim().toLowerCase();
    if (kindRaw === "agent" || kindRaw === "agency") {
      kind = kindRaw;
    } else if (kindRaw !== "") {
      errors.push({
        line: lineNumber,
        message: `Unknown kind "${cells[kindCol]}" — use "agent" or "agency".`,
      });
      continue;
    } else {
      // No usable kind in this row. It is inferred ONLY from an unambiguous
      // display-code prefix: an agent code starts with AG-, an agency code
      // with AC-. Anything else (a slug, a name, a uuid, an email) is
      // AMBIGUOUS — a uuid can be an agent OR an agency — so the file has to
      // say which wallet it means. Guessing "agent" would credit the wrong
      // pot, and guessing "agency" would break every agent-uuid import that
      // works today. The row is refused with the exact column to write.
      if (/^AC-/i.test(target)) {
        kind = "agency";
      } else if (/^AG-/i.test(target)) {
        kind = "agent";
      } else {
        errors.push({
          line: lineNumber,
          message:
            `Cannot tell whether "${target}" is an agent or an agency — add a \`kind\` column ` +
            'with "agent" or "agency" for this row (an AG-/AC- code is recognised on its own).',
        });
        continue;
      }
    }

    if (!amountRaw) {
      errors.push({ line: lineNumber, message: "The `amount` column is empty." });
      continue;
    }
    const amountCents = parseAmountToCents(amountRaw);
    if (amountCents === null) {
      errors.push({
        line: lineNumber,
        message: `"${amountRaw}" is not a valid amount — use a number like 250 or 250.00.`,
      });
      continue;
    }
    if (amountCents === 0) {
      errors.push({ line: lineNumber, message: "The amount cannot be zero." });
      continue;
    }

    let signed = amountCents;
    const directionRaw = directionCol === -1 ? "" : (cells[directionCol] ?? "").trim().toLowerCase();
    if (directionRaw) {
      if (directionRaw === "debit") {
        signed = -Math.abs(amountCents);
      } else if (directionRaw === "credit") {
        signed = Math.abs(amountCents);
      } else {
        errors.push({
          line: lineNumber,
          message: `Unknown direction "${cells[directionCol]}" — use "credit" or "debit".`,
        });
        continue;
      }
    }

    const reasonRaw = reasonCol === -1 ? "" : (cells[reasonCol] ?? "").trim();
    if (reasonRaw.length > MAX_REASON_LENGTH) {
      errors.push({
        line: lineNumber,
        message: `The reason is longer than ${MAX_REASON_LENGTH} characters.`,
      });
      continue;
    }

    rows.push({
      line: lineNumber,
      kind,
      target,
      amountCents: signed,
      reason: reasonRaw ? reasonRaw : null,
    });
  }

  return { rows, errors, fingerprint: fingerprintRows(rows) };
}
