import { describe, expect, it } from "vitest";
import { summarizeTraining } from "./training-surface";

describe("summarizeTraining (F2)", () => {
  it("zero published tutorials is not started, never done", () => {
    const summary = summarizeTraining([], {});
    expect(summary).toEqual({ total: 0, completed: 0, allDone: false, activeId: null });
  });

  it("picks the first unfinished lesson as active", () => {
    const tutorials = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const summary = summarizeTraining(tutorials, {
      a: { watched_percent: 100, completed: true },
      b: { watched_percent: 20, completed: false },
    });
    expect(summary.completed).toBe(1);
    expect(summary.allDone).toBe(false);
    expect(summary.activeId).toBe("b");
  });

  it("reports all done when every published tutorial is completed", () => {
    const summary = summarizeTraining([{ id: "a" }, { id: "b" }], {
      a: { watched_percent: 100, completed: true },
      b: { watched_percent: 100, completed: true },
    });
    expect(summary.completed).toBe(2);
    expect(summary.allDone).toBe(true);
    expect(summary.activeId).toBe("a");
  });
});
