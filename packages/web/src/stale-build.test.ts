import { describe, expect, it } from "vitest";
import { parseRestoreState } from "./stale-build";

describe("parseRestoreState", () => {
  it("有効な保存を返す", () => {
    const raw = JSON.stringify({
      v: 1,
      savedAt: 1_000,
      state: { pane: "kanban", draft: "下書き" }
    });
    expect(parseRestoreState(raw, 1_000)).toEqual({ pane: "kanban", draft: "下書き" });
    const documents = JSON.stringify({
      v: 1,
      savedAt: 1_000,
      state: { pane: "documents", draft: "" }
    });
    expect(parseRestoreState(documents, 1_000)).toEqual({ pane: "documents", draft: "" });
    const settings = JSON.stringify({
      v: 1,
      savedAt: 1_000,
      state: { pane: "settings", draft: "" }
    });
    expect(parseRestoreState(settings, 1_000)).toEqual({ pane: "settings", draft: "" });
    for (const pane of ["artifacts", "bots"]) {
      expect(parseRestoreState(JSON.stringify({ v: 1, savedAt: 1_000, state: { pane, draft: "" } }), 1_000)).toEqual({ pane, draft: "" });
    }
  });

  it("期限切れは null", () => {
    const raw = JSON.stringify({
      v: 1,
      savedAt: 1,
      state: { pane: "chat", draft: "" }
    });
    expect(parseRestoreState(raw, 1 + 11 * 60 * 1000)).toBeNull();
  });

  it("形が違うと null", () => {
    expect(parseRestoreState("{}", 1)).toBeNull();
    expect(parseRestoreState(null, 1)).toBeNull();
  });
});
