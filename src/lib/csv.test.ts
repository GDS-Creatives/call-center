import { describe, expect, it } from "vitest";
import { toCsv } from "./csv";

describe("toCsv", () => {
  it("outputs header and rows", () => {
    const result = toCsv(
      [{ name: "Alice", age: 30 }, { name: "Bob", age: 25 }],
      [{ key: "name", label: "Name" }, { key: "age", label: "Age" }],
    );
    expect(result).toBe("Name,Age\r\nAlice,30\r\nBob,25");
  });

  it("escapes commas", () => {
    const result = toCsv(
      [{ city: "New York, NY" }],
      [{ key: "city", label: "City" }],
    );
    expect(result).toBe('City\r\n"New York, NY"');
  });

  it("escapes quotes", () => {
    const result = toCsv(
      [{ note: 'He said "hello"' }],
      [{ key: "note", label: "Note" }],
    );
    expect(result).toBe('Note\r\n"He said ""hello"""');
  });

  it("handles empty rows", () => {
    const result = toCsv([], [{ key: "a", label: "A" }]);
    expect(result).toBe("A");
  });

  it("handles null values", () => {
    const result = toCsv(
      [{ name: "Alice", age: null }],
      [{ key: "name", label: "Name" }, { key: "age", label: "Age" }],
    );
    expect(result).toBe("Name,Age\r\nAlice,");
  });

  it("neutralises a formula so a cell cannot execute when the file is opened", () => {
    const result = toCsv(
      [{ reason: "=cmd|'/c calc'!A0", tag: "+1+1", at: "@SUM(A1)" }],
      [{ key: "reason", label: "Reason" }, { key: "tag", label: "Tag" }, { key: "at", label: "At" }],
    );
    expect(result).toBe("Reason,Tag,At\r\n'=cmd|'/c calc'!A0,'+1+1,'@SUM(A1)");
  });

  it("leaves a negative number as a number", () => {
    const result = toCsv(
      [{ amount_cents: -1600 }],
      [{ key: "amount_cents", label: "Amount (cents)" }],
    );
    expect(result).toBe("Amount (cents)\r\n-1600");
  });

  it("leaves a formatted negative amount alone — it is money, not a formula", () => {
    const result = toCsv(
      [{ amount: "-$5.00", balance: "-$1,200.50" }],
      [{ key: "amount", label: "Amount" }, { key: "balance", label: "Balance After" }],
    );
    // The thousands separator still needs the usual CSV quoting; only the
    // formula guard must stay away from a money string.
    expect(result).toBe('Amount,Balance After\r\n-$5.00,"-$1,200.50"');
  });

  it("still neutralises a minus that really is a formula", () => {
    const result = toCsv(
      [{ a: "-A1", b: "-2+cmd|'/c calc'!A0" }],
      [{ key: "a", label: "A" }, { key: "b", label: "B" }],
    );
    expect(result).toBe("A,B\r\n'-A1,'-2+cmd|'/c calc'!A0");
  });

  it("neutralises a formula that hides behind leading whitespace or a BOM", () => {
    const result = toCsv(
      [{ a: " =SUM(A1)", b: "\uFEFF=HYPERLINK(\"http://x\")" }],
      [{ key: "a", label: "A" }, { key: "b", label: "B" }],
    );
    expect(result).toBe('A,B\r\n\' =SUM(A1),"\'\uFEFF=HYPERLINK(""http://x"")"');
  });

  it("still quotes a neutralised cell that also contains a comma", () => {
    const result = toCsv(
      [{ reason: "=SUM(A1), urgent" }],
      [{ key: "reason", label: "Reason" }],
    );
    expect(result).toBe('Reason\r\n"\'=SUM(A1), urgent"');
  });
});
