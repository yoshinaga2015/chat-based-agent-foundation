import { describe, expect, it } from "vitest";
import { manageThreadTool, setMailSendingTool, type SessionOp } from "./sessionTools";

const threads = [
  { id: "t1", title: "最初", model: null, active: false },
  { id: "t2", title: "今", model: null, active: true }
];

describe("会話とメール送信のツール", () => {
  it("一覧を返し、名前とモデルは id を省くと今の会話に当てる", () => {
    const ops: SessionOp[] = [];
    expect(manageThreadTool({ threads, env: {} }, ops, { op: "list" })).toMatchObject({ ok: true, threads: [{ id: "t1" }, { id: "t2", active: true }] });
    expect(manageThreadTool({ threads, env: {} }, ops, { op: "rename", title: "相談" })).toMatchObject({ ok: true });
    expect(ops).toEqual([{ kind: "thread_rename", id: "t2", title: "相談" }]);
  });

  it("知らない会話、一覧の外のモデル、渡されていない一覧は断る", () => {
    const ops: SessionOp[] = [];
    expect(manageThreadTool({ threads, env: {} }, ops, { op: "select", id: "t9" })).toMatchObject({ ok: false, reason: "record_not_found" });
    expect(manageThreadTool({ threads, env: {} }, ops, { op: "model", model: "anthropic/claude-opus-9" })).toMatchObject({ ok: false, reason: "invalid_value" });
    expect(manageThreadTool({ env: {} }, ops, { op: "list" })).toMatchObject({ ok: false, reason: "unavailable" });
    expect(ops).toEqual([]);
  });

  it("メール送信は真偽値だけを受ける", () => {
    const ops: SessionOp[] = [];
    expect(setMailSendingTool({ mailSending: false }, ops, { enabled: "yes" })).toMatchObject({ ok: false });
    expect(setMailSendingTool({}, ops, { enabled: true })).toMatchObject({ ok: false, reason: "unavailable" });
    expect(setMailSendingTool({ mailSending: false }, ops, { enabled: true })).toMatchObject({ ok: true, enabled: true });
    expect(ops).toEqual([{ kind: "mail_sending", enabled: true }]);
  });
});
