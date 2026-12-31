import { describe, expect, it } from "vitest";
import { applyCardChange, emptyBoard } from "./kanban";
import { emptyLedger } from "./ledger";
import { runTurn, type TurnInput } from "./turn";

const now = Date.parse("2026-12-31T00:00:00Z");

function read(args: Record<string, unknown>, extra: Partial<TurnInput> = {}): unknown {
  const made = applyCardChange(emptyBoard(), { create: true, id: "c1", title: "見積もり", body: "A 社は返事待ち" }, now);
  if (!made.ok) throw new Error("card");
  return runTurn({
    ledger: emptyLedger(),
    board: made.board,
    now,
    userText: "読んで",
    steps: [{ calls: [{ name: "read_records", args }] }, { text: "読んだ" }],
    artifacts: [{ id: "art-1", title: "報告", body: "# 先月まで" }],
    ...extra
  }).toolLog[0];
}

describe("カードと Artifact を読む", () => {
  it("id を省くと一覧、id を書くと本文まで返す", () => {
    expect(read({ kind: "card" })).toEqual({ ok: true, records: [{ id: "c1", title: "見積もり", state: "未着手", due: null }] });
    expect(read({ kind: "card", id: "c1" })).toMatchObject({ ok: true, record: { body: "A 社は返事待ち" } });
    expect(read({ kind: "artifact" })).toEqual({ ok: true, records: [{ id: "art-1", title: "報告" }] });
    expect(read({ kind: "artifact", id: "art-1" })).toMatchObject({ ok: true, record: { body: "# 先月まで" } });
  });

  it("無い id は断る。Artifact を渡していない回では読めない", () => {
    expect(read({ kind: "card", id: "x" })).toMatchObject({ ok: false, reason: "record_not_found" });
    expect(read({ kind: "artifact" }, { artifacts: undefined })).toMatchObject({ ok: false, reason: "unavailable" });
  });
});
