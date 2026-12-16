import { describe, it, expect } from "vitest";
import {
  parseAmountToCents,
  splitCsvLine,
  parseCreditCsv,
  fingerprintRows,
  assignRowKeys,
  fileBatchId,
  rowContent,
  sha256Hex,
} from "./credit-csv";

describe("parseAmountToCents", () => {
  it("parses whole dollars", () => {
    expect(parseAmountToCents("250")).toBe(25000);
  });

  it("parses cents without floating point drift", () => {
    expect(parseAmountToCents("250.00")).toBe(25000);
    expect(parseAmountToCents("0.10")).toBe(10);
    // 0.1 + 0.2 !== 0.3 in binary floating point. Money must not care.
    expect(parseAmountToCents("0.30")).toBe(30);
    expect(parseAmountToCents("19.99")).toBe(1999);
  });

  it("parses a single decimal digit", () => {
    expect(parseAmountToCents("250.5")).toBe(25050);
  });

  it("keeps the sign", () => {
    expect(parseAmountToCents("-25.50")).toBe(-2550);
  });

  it("tolerates a leading $", () => {
    expect(parseAmountToCents("$50")).toBe(5000);
    expect(parseAmountToCents("$50.25")).toBe(5025);
  });

  it("REJECTS a trailing comma — \"50,\" is not a number", () => {
    // A parser that accepts it turns a typo into a movement of a size the
    // admin never read.
    expect(parseAmountToCents("50,")).toBeNull();
    expect(parseAmountToCents("50.00,")).toBeNull();
  });

  it("rejects anything that is not a plain decimal", () => {
    expect(parseAmountToCents("")).toBeNull();
    expect(parseAmountToCents("abc")).toBeNull();
    expect(parseAmountToCents("1,000")).toBeNull();
    expect(parseAmountToCents("1e3")).toBeNull();
    expect(parseAmountToCents("10.999")).toBeNull();
    expect(parseAmountToCents("10.5.5")).toBeNull();
    expect(parseAmountToCents(" 12 ")).toBe(1200);
  });
});

describe("splitCsvLine", () => {
  it("splits plain fields", () => {
    expect(splitCsvLine("a,b,c")).toEqual(["a", "b", "c"]);
  });

  it("keeps commas inside quoted fields", () => {
    expect(splitCsvLine('a,"b,c",d')).toEqual(["a", "b,c", "d"]);
  });

  it("unescapes doubled quotes", () => {
    expect(splitCsvLine('a,"say ""hi""",c')).toEqual(["a", 'say "hi"', "c"]);
  });

  it("trims surrounding whitespace", () => {
    expect(splitCsvLine(" a , b ")).toEqual(["a", "b"]);
  });

  it("rejects an unterminated quoted field", () => {
    expect(() => splitCsvLine('a,"unterminated')).toThrow(/Unterminated quoted field/);
  });
});

describe("parseCreditCsv", () => {
  it("parses the documented format", () => {
    const result = parseCreditCsv(
      ["kind,target,amount,direction,reason", "agent,AG-0002,250.00,credit,Goodwill credit"].join("\n"),
    );
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      line: 2,
      kind: "agent",
      target: "AG-0002",
      amountCents: 25000,
      reason: "Goodwill credit",
    });
  });

  it("treats a negative amount as a debit", () => {
    const result = parseCreditCsv("target,amount\nAG-0002,-25.50\n");
    expect(result.errors).toEqual([]);
    expect(result.rows[0].amountCents).toBe(-2550);
  });

  it("lets the direction column override the sign", () => {
    const result = parseCreditCsv("target,amount,direction\nAG-0002,25.50,debit\n");
    expect(result.errors).toEqual([]);
    expect(result.rows[0].amountCents).toBe(-2550);

    const credited = parseCreditCsv("target,amount,direction\nAG-0002,-25.50,credit\n");
    expect(credited.errors).toEqual([]);
    expect(credited.rows[0].amountCents).toBe(2550);
  });

  it("infers the kind from the code when the column is absent", () => {
    const result = parseCreditCsv("target,amount\nAG-0002,10\nAC-0001,20\n");
    expect(result.errors).toEqual([]);
    expect(result.rows[0].kind).toBe("agent");
    expect(result.rows[1].kind).toBe("agency");
  });

  it("REFUSES a target it cannot classify when the kind column is absent", () => {
    // An agency slug / name / uuid without a kind column used to be
    // inferred as an AGENT — which credits the wrong pot.
    const agency = parseCreditCsv("target,amount\nacme-agency,10\n");
    expect(agency.rows).toHaveLength(0);
    expect(agency.errors).toHaveLength(1);
    expect(agency.errors[0].message).toContain("kind");

    // A uuid is ambiguous: it can be an agent OR an agency.
    const uuid = parseCreditCsv("target,amount\n7f3c1f9e-0b6a-4f2e-9c1d-5b7a2f3e4d5a,10\n");
    expect(uuid.rows).toHaveLength(0);
    expect(uuid.errors[0].message).toContain("kind");
  });

  it("REFUSES an agency UUID when the kind column is absent", () => {
    // A uuid is ambiguous: it can be an agent OR an agency. Crediting the
    // wrong pot is not a mistake the platform can undo, so the row is
    // refused with the exact column to write.
    const result = parseCreditCsv(
      "target,amount\n7f3c1f9e-0b6a-4f2e-9c1d-5b7a2f3e4d5a,10\n",
    );
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain("kind");
    expect(result.errors[0].line).toBe(2);
  });

  it("REFUSES an agency SLUG when the kind column is absent", () => {
    const result = parseCreditCsv("target,amount\nacme-agency,10\n");
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain("kind");
    expect(result.errors[0].line).toBe(2);
  });

  it("accepts an ambiguous target when the kind column says which wallet it is", () => {
    const agent = parseCreditCsv(
      "kind,target,amount\nagent,7f3c1f9e-0b6a-4f2e-9c1d-5b7a2f3e4d5a,10\n",
    );
    expect(agent.errors).toEqual([]);
    expect(agent.rows[0]).toMatchObject({ kind: "agent" });

    const agency = parseCreditCsv(
      "kind,target,amount\nagency,7f3c1f9e-0b6a-4f2e-9c1d-5b7a2f3e4d5a,10\n",
    );
    expect(agency.errors).toEqual([]);
    expect(agency.rows[0]).toMatchObject({ kind: "agency" });
  });

  it("refuses an unknown kind value instead of guessing", () => {
    const result = parseCreditCsv("kind,target,amount\nwallet,AG-0002,10\n");
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0].message).toContain("agent");
  });

  it("accepts header aliases", () => {
    const result = parseCreditCsv("agent_code,amount_usd,note\nAG-0002,10,hello\n");
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({ target: "AG-0002", amountCents: 1000, reason: "hello" });
  });

  it("reports the line number of a bad row and keeps parsing", () => {
    const result = parseCreditCsv(
      ["target,amount", "AG-0002,10", "AG-0003,abc", "AG-0004,20"].join("\n"),
    );
    expect(result.rows).toHaveLength(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].line).toBe(3);
    expect(result.errors[0].message).toContain("abc");
  });

  it("rejects a zero amount", () => {
    const result = parseCreditCsv("target,amount\nAG-0002,0\n");
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0].message).toContain("cannot be zero");
  });

  it("rejects an empty target", () => {
    const result = parseCreditCsv("target,amount\n,10\n");
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0].message).toContain("target");
  });

  it("rejects an unknown kind or direction", () => {
    const badKind = parseCreditCsv("kind,target,amount\nwallet,AG-0002,10\n");
    expect(badKind.errors[0].message).toContain("agent");

    const badDirection = parseCreditCsv("target,amount,direction\nAG-0002,10,sideways\n");
    expect(badDirection.errors[0].message).toContain("credit");
  });

  it("requires a target and an amount column", () => {
    const result = parseCreditCsv("foo,bar\n1,2\n");
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0].message).toContain("target");
  });

  it("reports an empty file", () => {
    const result = parseCreditCsv("");
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0].message).toContain("empty");
  });

  it("strips a UTF-8 BOM and CRLF line endings", () => {
    const result = parseCreditCsv("\uFEFFtarget,amount\r\nAG-0002,10\r\n");
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({ target: "AG-0002", amountCents: 1000 });
  });

  it("skips blank lines", () => {
    const result = parseCreditCsv("target,amount\n\nAG-0002,10\n\n");
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toEqual([]);
  });

  it("caps the number of rows", () => {
    const lines = ["target,amount"];
    for (let i = 0; i < 600; i++) lines.push(`AG-${String(i).padStart(4, "0")},1`);
    const result = parseCreditCsv(lines.join("\n"));
    expect(result.rows.length).toBeLessThanOrEqual(500);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0].message).toContain("at most 500");
  });

  it("keeps a quoted reason with commas", () => {
    const result = parseCreditCsv('target,amount,reason\nAG-0002,10,"a, b, c"\n');
    expect(result.rows[0].reason).toBe("a, b, c");
  });

  it("parses a quoted multiline reason as one row", () => {
    const result = parseCreditCsv(
      [
        "kind,target,amount,direction,reason",
        'agent,AG-0002,250.00,credit,"Goodwill credit',
        'continued, see ticket 42"',
      ].join("\n"),
    );

    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      line: 2,
      kind: "agent",
      target: "AG-0002",
      amountCents: 25000,
      reason: "Goodwill credit\ncontinued, see ticket 42",
    });
  });

  it("preserves a CRLF newline inside a quoted reason", () => {
    const result = parseCreditCsv(
      [
        "target,amount,reason",
        'AG-0002,10,"Goodwill credit',
        'continued"',
      ].join("\r\n"),
    );

    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].reason).toBe("Goodwill credit\r\ncontinued");
  });

  it("rejects an unterminated quote without parsing the following physical line as a row", () => {
    const result = parseCreditCsv(
      [
        "kind,target,amount,direction,reason",
        'agent,AG-0002,250.00,credit,"Goodwill credit',
        "agent,AG-0003,20,credit,continued",
      ].join("\n"),
    );

    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].line).toBe(2);
    expect(result.errors[0].message).toContain("Unterminated quoted field");
    expect(result.rows.some((row) => row.target === "AG-0003")).toBe(false);
  });

  it("rejects trailing garbage after a closing quote", () => {
    const result = parseCreditCsv('target,amount,reason\nAG-0002,10,"reason"garbage\n');

    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].line).toBe(2);
    expect(result.errors[0].message).toContain("closing quote");
  });

  it("rejects a record with surplus cells", () => {
    const result = parseCreditCsv(
      "kind,target,amount,direction,reason\nagent,AG-0002,10,credit,Goodwill,extra\n",
    );

    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].line).toBe(2);
    expect(result.errors[0].message).toContain("surplus");
  });

  it("rejects a record with too few cells", () => {
    const result = parseCreditCsv("kind,target,amount,direction,reason\nagent,AG-0002\n");

    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].line).toBe(2);
    expect(result.errors[0].message).toContain("target");
    expect(result.errors[0].message).toContain("amount");
  });

  it("accepts omitted optional trailing direction and reason cells", () => {
    const result = parseCreditCsv("kind,target,amount,direction,reason\nagent,AG-0002,10\n");

    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      kind: "agent",
      target: "AG-0002",
      amountCents: 1000,
      reason: null,
    });
  });

  it("rejects a reason that is too long", () => {
    const result = parseCreditCsv(`target,amount,reason\nAG-0002,10,${"x".repeat(241)}\n`);
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0].message).toContain("240");
  });
});

describe("fingerprintRows", () => {
  const row = (target: string, amountCents: number, reason: string | null = null) => ({
    line: 1,
    kind: "agent" as const,
    target,
    amountCents,
    reason,
  });

  it("is stable for the same rows", () => {
    expect(fingerprintRows([row("AG-0002", 1000)])).toBe(fingerprintRows([row("AG-0002", 1000)]));
  });

  it("does not depend on the row order", () => {
    const a = row("AG-0002", 1000);
    const b = row("AG-0003", 2000);
    expect(fingerprintRows([a, b])).toBe(fingerprintRows([b, a]));
  });

  it("does not depend on the target's case", () => {
    expect(fingerprintRows([row("ag-0002", 1000)])).toBe(fingerprintRows([row("AG-0002", 1000)]));
  });

  it("changes when the money changes", () => {
    expect(fingerprintRows([row("AG-0002", 1000)])).not.toBe(fingerprintRows([row("AG-0002", 2000)]));
  });

  it("changes when the reason changes", () => {
    expect(fingerprintRows([row("AG-0002", 1000, "a")])).not.toBe(
      fingerprintRows([row("AG-0002", 1000, "b")]),
    );
  });

  it("distinguishes two identical rows from one", () => {
    expect(fingerprintRows([row("AG-0002", 1000), row("AG-0002", 1000)])).not.toBe(
      fingerprintRows([row("AG-0002", 1000)]),
    );
  });
});

describe("assignRowKeys", () => {
  const row = (target: string, amountCents: number) => ({
    line: 1,
    kind: "agent" as const,
    target,
    amountCents,
    reason: null,
  });

  it("gives identical rows different keys", () => {
    const keyed = assignRowKeys([row("AG-0002", 1000), row("AG-0002", 1000)]);
    expect(keyed[0].key).not.toBe(keyed[1].key);
  });

  it("keeps the key set stable when the file is reordered", () => {
    const a = row("AG-0002", 1000);
    const b = row("AG-0003", 2000);
    const c = row("AG-0004", 3000);
    const first = assignRowKeys([a, b, c]).map((r) => r.key).sort();
    const second = assignRowKeys([c, a, b]).map((r) => r.key).sort();
    expect(first).toEqual(second);
  });

  it("gives different rows different keys", () => {
    const keyed = assignRowKeys([row("AG-0002", 1000), row("AG-0003", 1000)]);
    expect(keyed[0].key).not.toBe(keyed[1].key);
  });

  it("gives a multiline record a stable, distinct row key", () => {
    const multiline = parseCreditCsv(
      ["target,amount,reason", 'AG-0002,10,"first line', 'second line"'].join("\n"),
    );
    const singleLine = parseCreditCsv("target,amount,reason\nAG-0002,10,first line second line\n");

    const firstKey = assignRowKeys(multiline.rows)[0].key;
    const secondKey = assignRowKeys(multiline.rows)[0].key;
    const differentKey = assignRowKeys(singleLine.rows)[0].key;

    expect(firstKey).toBe(secondKey);
    expect(firstKey).not.toBe(differentKey);
  });
});

describe("fileBatchId", () => {
  it("is stable for the same file", () => {
    expect(fileBatchId("a,b\n")).toBe(fileBatchId("a,b\n"));
  });

  it("changes when the file changes", () => {
    expect(fileBatchId("a,b\n")).not.toBe(fileBatchId("a,c\n"));
  });

  it("is a full SHA-256 digest", () => {
    expect(fileBatchId("a,b\n")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("sha256Hex", () => {
  it("matches the published SHA-256 vectors", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("hashes a multi-byte character as UTF-8", () => {
    // "€" is three bytes (e2 82 ac); "😀" is four.
    expect(sha256Hex("€")).toBe(
      "c4cc90ed3d26f12d4b08a75140970a7904035c31cbb4515a83f19b9003c00d1d",
    );
    expect(sha256Hex("😀")).toBe(
      "f0443a342c5ef54783a111b51ba56c938e474c32324d90c3a60c9c8e3a37e2d9",
    );
  });

  it("hashes a long string across several blocks", () => {
    expect(sha256Hex("a".repeat(1000))).toBe(
      "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3",
    );
  });
});

describe("the canonical row content (no collisions)", () => {
  const row = (
    target: string,
    amountCents: number,
    reason: string | null = null,
    kind: "agent" | "agency" = "agent",
  ) => ({ line: 1, kind, target, amountCents, reason });

  it("length-prefixes every field, so a separator inside a field cannot shift it", () => {
    // The old format joined the fields with "|": these two rows produced the
    // SAME string, so two different adjustments shared one idempotency key
    // and the second import was refused as a duplicate.
    const first = row("x", 100, "50|100");
    const second = row("x|100", 50, "100");
    expect(rowContent(first)).not.toBe(rowContent(second));

    const keyed = assignRowKeys([first, second]);
    expect(keyed[0].key).not.toBe(keyed[1].key);
  });

  it("keeps a separator inside the target and a separator inside the reason apart", () => {
    const keyed = assignRowKeys([row("x|50", 100), row("x", 50, "100")]);
    expect(keyed[0].key).not.toBe(keyed[1].key);
  });

  it("keeps two rows apart when only the wallet kind differs", () => {
    expect(fingerprintRows([row("AG-0002", 1000, "a", "agent")])).not.toBe(
      fingerprintRows([row("AG-0002", 1000, "a", "agency")]),
    );
  });
});
