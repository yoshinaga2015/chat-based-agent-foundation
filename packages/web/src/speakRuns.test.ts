import { describe, expect, it } from "vitest";
import { endRun, isWaiting, lineFromLabel, pruneEnded, reconnectPlan, runNote, runningThreadIds, runsInThread, SPEAK_WAITING_STATUS, startRun } from "./speakRuns";
import { applyStatusProgress } from "./speakThreadProgress";

describe("speakRuns", () => {
  const line = { role: "user" as const, text: "頼みごと" };

  it("会話ごとに返答を分け、走っている会話を返す", () => {
    const runs = [startRun({ key: "a", threadId: "t1", line }), startRun({ key: "b", threadId: "t2", line }), endRun(startRun({ key: "c", threadId: "t3", line }), "stopped")];
    expect(runsInThread(runs, "t1").map((run) => run.key)).toEqual(["a"]);
    expect(runningThreadIds(runs)).toEqual(["t1", "t2"]);
  });

  it("前の返答を待っている返答を見分け、始まったら待っていないとみなす", () => {
    const waiting = { ...startRun({ key: "a", threadId: "t1", line }), ...applyStatusProgress(startRun({ key: "a", threadId: "t1", line }), SPEAK_WAITING_STATUS) };
    expect(isWaiting(waiting)).toBe(true);
    expect(isWaiting({ ...waiting, ...applyStatusProgress(waiting, "考えています…") })).toBe(false);
  });

  it("保存せずに終わった返答の跡は、その会話で次に送るときに片付ける", () => {
    const runs = [endRun(startRun({ key: "a", threadId: "t1", line }), "stopped", "取り消しました"), endRun(startRun({ key: "b", threadId: "t2", line }), "interrupted")];
    expect(runs[0]!.endedText).toBe("取り消しました");
    expect(pruneEnded(runs, "t1").map((run) => run.key)).toEqual(["b"]);
  });

  it("開き直したときは、サーバーが覚えている見出しから発言を作る", () => {
    expect(lineFromLabel({ text: "", attachments: [{ name: "a.pdf", media: "application/pdf" }] })).toEqual({ role: "user", text: "（添付のみ）", attachments: [{ name: "a.pdf", media: "application/pdf" }] });
    expect(lineFromLabel(undefined)).toBeNull();
  });
});

describe("受信が切れた返答のつなぎ直し", () => {
  const base = startRun({ key: "run-1", threadId: "t1", line: { role: "user", text: "資料です" } });

  it("受け付け済みなら、その id で読み直す", () => {
    expect(reconnectPlan({ ...base, runId: "r1" }, [], [])).toEqual({ kind: "reattach", runId: "r1" });
  });

  it("受け付けの知らせの前に切れたら、同じ会話で走っていて、まだ追っていない返答を拾う", () => {
    const followed = { ...base, key: "run-0", runId: "r0" };
    const active = [{ runId: "r0", threadId: "t1" }, { runId: "r9", threadId: "t2" }, { runId: "r2", threadId: "t1" }];
    expect(reconnectPlan(base, active, [followed, base])).toEqual({ kind: "adopt", runId: "r2" });
  });

  it("走っている返答が見つからなければ、届かなかったかもしれないとする", () => {
    expect(reconnectPlan(base, [{ runId: "r9", threadId: "t2" }], [base])).toEqual({ kind: "lost" });
  });

  it("送り終わるまでは開いたままにしてもらい、受け付けたあとは閉じてよいと添える", () => {
    expect(runNote(base)).toContain("開いたまま");
    expect(runNote({ ...base, runId: "r1" })).toContain("閉じても止まりません");
    expect(runNote({ ...base, runId: "r1", reconnecting: true })).toContain("接続し直しています");
    expect(runNote(endRun({ ...base, runId: "r1" }, "stopped"))).toBe("");
  });
});
