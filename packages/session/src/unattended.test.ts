import { describe, expect, it } from "vitest";
import { UNATTENDED_MODEL, type ChatComplete, type Workflow } from "agent";
import { createSession, createThread, mergeSpeakCommit, type Session } from "./session";
import { dialogueFromSession, dumpSession, loadSession } from "./blob";
import { clockReportMail, markRunMail, runClock } from "./unattended";

const now = Date.parse("2026-11-28T03:00:00Z");
const HOUR = 60 * 60 * 1000;

function flow(extra: Partial<Workflow> = {}): Workflow {
  return {
    id: "定点観測",
    name: "定点観測",
    enabled: true,
    schedule: { kind: "interval", everyHours: 1, nextFireAt: now - 1 },
    steps: [{ id: "turn", type: "agent_turn", skill: "rent-survey", prompt: "神南の1LDKを調べる" }],
    ...extra
  };
}

function withFlow(workflow: Workflow): Session {
  const session = createThread(createSession(), now - HOUR);
  return { ...session, desk: { ...session.desk, workflows: [workflow] } };
}

function withSpend(session: Session, unattendedSpend: Record<string, number>): Session {
  return { ...session, desk: { ...session.desk, unattendedSpend } };
}

describe("無人の回の費用", () => {
  const complete: ChatComplete = async ({ messages }) =>
    String(messages[0]?.content).includes("報告メール用の要約")
      ? { content: "要約", toolCalls: [], tokens: 1, usage: { input: 100_000, output: 0 } }
      : { content: "済み", toolCalls: [], tokens: 1, usage: { input: 200_000, output: 0 } };

  it("使った額（要約を含む）を日ごとに積み、定期実行を消しても残る", async () => {
    const out = await runClock(withFlow(flow()), now, { complete, env: {} });
    expect(out.session.desk.unattendedSpend["2026-11-28"]).toBeCloseTo(4.5, 6);
    expect(out.session.desk.workflows[0]!.runs?.[0]?.yen).toBeCloseTo(4.5, 6);
    const deleted = { ...out.session, desk: { ...out.session.desk, workflows: [] } };
    expect(loadSession(dumpSession(deleted)).desk.unattendedSpend["2026-11-28"]).toBeCloseTo(4.5, 6);
    expect(dialogueFromSession(deleted).unattendedSpend).toBeDefined();
  });

  it("人のいない回でも Artifact に残せる。消すことはできない", async () => {
    const calls = (args: object): ChatComplete => {
      let sent = false;
      return async ({ messages }) => {
        if (sent || String(messages[0]?.content).includes("報告メール用の要約")) return { content: "済み", toolCalls: [], tokens: 1 };
        sent = true;
        return { content: null, tokens: 1, toolCalls: [{ id: "1", type: "function", function: { name: "save_artifact", arguments: JSON.stringify(args) } }] };
      };
    };
    const saved = await runClock(withFlow(flow()), now, { complete: calls({ title: "今週のまとめ", body: "本文" }), env: {} });
    expect(saved.session.desk.artifacts.map((row) => row.title)).toEqual(["今週のまとめ"]);
    const again = { ...saved.session, desk: { ...saved.session.desk, workflows: [flow()] } };
    const kept = await runClock(again, now, { complete: calls({ op: "delete", id: saved.session.desk.artifacts[0]!.id }), env: {} });
    expect(kept.session.desk.artifacts).toHaveLength(1);
  });

  it("画面で決めた上限で止める", async () => {
    const start = withSpend(withFlow(flow()), { "2026-11-27": 4 });
    const capped = { ...start, desk: { ...start.desk, unattendedCaps: { perRunYen: 1, perDayYen: 2, perMonthYen: 4 } } };
    const out = await runClock(capped, now, { complete, env: {} });
    expect(out.runs[0]?.stopped).toBe("no_budget");
    expect(loadSession(dumpSession(capped)).desk.unattendedCaps).toEqual({ perRunYen: 1, perDayYen: 2, perMonthYen: 4 });
  });

  it("日ごとの記録がない古い保存は、定期実行の記録から作る", () => {
    const blob = dumpSession(withFlow(flow({ runs: [{ at: now, yen: 3 }, { at: now - 24 * HOUR, yen: 2 }] })));
    delete blob.unattendedSpend;
    expect(loadSession(blob).desk.unattendedSpend).toEqual({ "2026-11-28": 3, "2026-11-27": 2 });
  });

  it("利用者の会話のトークンの上限が 0 でも、無人の回は円の上限の内側で動く", async () => {
    const saved = process.env.FUDO_DAILY_TOKEN_CAP;
    process.env.FUDO_DAILY_TOKEN_CAP = "0";
    try {
      const out = await runClock(withFlow(flow()), now, { complete, env: {} });
      expect(out.runs[0]?.stopped).toBeUndefined();
      expect(out.runs[0]?.reply).toBe("済み");
    } finally {
      if (saved === undefined) delete process.env.FUDO_DAILY_TOKEN_CAP;
      else process.env.FUDO_DAILY_TOKEN_CAP = saved;
    }
  });

  it("壊れた上限は読み捨てて、既定に戻す", () => {
    const blob = { ...dumpSession(withFlow(flow())), unattendedCaps: { perRunYen: 99, perDayYen: 1, perMonthYen: 1 } };
    expect(loadSession(blob).desk.unattendedCaps).toBeNull();
  });
});

describe("runClock", () => {
  it("ワークフローのスレッドで無人のターンを回し、費用を記録して表示中のスレッドを保つ", async () => {
    const start = withFlow(flow());
    const viewing = start.activeThreadId;
    let userText = "";
    const complete: ChatComplete = async ({ messages }) => {
      if (String(messages[0]?.content).includes("報告メール用の要約")) return { content: "要約", toolCalls: [], tokens: 0 };
      userText = String(messages.at(-1)?.content ?? "");
      return { content: "相場は月9.2万円でした。", toolCalls: [], tokens: 30_000, usage: { input: 20_000, output: 10_000 } };
    };
    const out = await runClock(start, now, { complete, env: {} });
    expect(out.runs).toHaveLength(1);
    const run = out.runs[0]!;
    const thread = out.session.threads.find((item) => item.id === run.threadId);
    expect(thread).toMatchObject({ title: "定点観測", titleLocked: true, model: UNATTENDED_MODEL });
    expect(thread?.lines.at(-1)?.text).toContain("9.2万円");
    expect(userText).toContain("神南の1LDKを調べる");
    expect(out.session.activeThreadId).toBe(viewing);
    const saved = out.session.desk.workflows[0]!;
    expect(saved.threadId).toBe(run.threadId);
    expect(saved.runs?.[0]?.yen).toBeCloseTo(((20_000 * 0.1 + 10_000 * 0.3) / 1_000_000) * 150, 6);
    expect(saved.schedule!.nextFireAt).toBeGreaterThan(now);
    expect(out.tokensUsed).toBe(30_000);
  }, 20_000);

  it("2回目は同じスレッドに書く", async () => {
    const complete: ChatComplete = async () => ({ content: "済み", toolCalls: [], tokens: 1, usage: { input: 1, output: 0 } });
    const first = await runClock(withFlow(flow()), now, { complete, env: {} });
    const due = first.session.desk.workflows[0]!.schedule!.nextFireAt;
    const second = await runClock(first.session, due, { complete, env: {} });
    expect(second.runs[0]?.threadId).toBe(first.runs[0]?.threadId);
    expect(second.session.desk.workflows[0]?.runs).toHaveLength(2);
  });

  it("その日の上限に届いていたら呼ばずに記録だけ残す", async () => {
    let calls = 0;
    const complete: ChatComplete = async () => {
      calls += 1;
      return { content: "x", toolCalls: [], tokens: 1 };
    };
    const out = await runClock(withSpend(withFlow(flow()), { "2026-11-28": 20 }), now, { complete, env: {} });
    expect(calls).toBe(0);
    expect(out.runs[0]?.stopped).toBe("no_budget");
    const thread = out.session.threads.find((item) => item.id === out.runs[0]?.threadId);
    expect(thread?.lines.at(-1)?.text).toContain("費用の上限");
    expect(out.session.desk.workflows[0]!.schedule!.nextFireAt).toBeGreaterThan(now);
  });

  it("対話モデルがないときは失敗として記録する", async () => {
    const out = await runClock(withFlow(flow()), now, { complete: null, env: {} });
    expect(out.runs[0]?.stopped).toBe("failed");
  });

  it("期日前は何もしない", async () => {
    const start = withFlow(flow({ schedule: { kind: "interval", everyHours: 1, nextFireAt: now + HOUR } }));
    const out = await runClock(start, now, { complete: null, env: {} });
    expect(out.runs).toHaveLength(0);
    expect(out.session.desk.workflows).toEqual(start.desk.workflows);
  });

  it("並んだ利用者のターンが後から確定しても、回した記録と次の実行時刻は戻らない", async () => {
    const start = withFlow(flow());
    const complete: ChatComplete = async () => ({ content: "済み", toolCalls: [], tokens: 1, usage: { input: 1, output: 0 } });
    const clock = await runClock(start, now, { complete, env: {} });
    const spoken = { ...start, threads: start.threads.map((thread) => ({ ...thread, lines: [{ role: "user" as const, text: "こんにちは" }] })) };
    const merged = mergeSpeakCommit(clock.session, spoken, start.activeThreadId!);
    const saved = merged.desk.workflows[0]!;
    expect(saved.runs).toHaveLength(1);
    expect(saved.schedule!.nextFireAt).toBe(clock.session.desk.workflows[0]!.schedule!.nextFireAt);
  });

  it("報告メールに、その回の本文、費用、次の実行を書き、送った結果を記録に足す", async () => {
    const complete: ChatComplete = async ({ messages }) => {
      if (String(messages[0]?.content).includes("報告メール用の要約")) throw new Error("ai down");
      return { content: "相場は月9.2万円でした。", toolCalls: [], tokens: 1, usage: { input: 500_000, output: 0 } };
    };
    const out = await runClock(withFlow(flow()), now, { complete, env: {} });
    const run = out.runs[0]!;
    expect(run.reply).toBe("相場は月9.2万円でした。");
    const mail = clockReportMail(out.session, run);
    expect(mail.subject).toBe("【fudo】定点観測：完了しました");
    expect(mail.text).toContain("11/28 12:00 の回");
    expect(mail.text).toContain("相場は月9.2万円でした。");
    expect(mail.text).toContain("費用: 7.5円");
    expect(mail.text).toContain("次の実行: 11/28 13:00");
    const marked = markRunMail(out.session, run.workflowId, run.at, "sent");
    expect(marked.desk.workflows[0]?.runs?.[0]?.mail).toBe("sent");
    const merged = mergeSpeakCommit(out.session, marked, run.threadId);
    expect(merged.desk.workflows[0]?.runs?.[0]?.mail).toBe("sent");
  });

  it("報告メールに、その回の要約を別に作って入れる。費用は回に含める", async () => {
    const inputs: string[] = [];
    const complete: ChatComplete = async ({ messages }) => {
      if (String(messages[0]?.content).includes("報告メール用の要約")) {
        inputs.push(String(messages.at(-1)?.content));
        return { content: "神南の1LDKは月9.2万円（3件）。", toolCalls: [], tokens: 100, usage: { input: 1_000, output: 100 } };
      }
      return { content: "調べ終えました。", toolCalls: [], tokens: 10, usage: { input: 1_000, output: 1_000 } };
    };
    const out = await runClock(withFlow(flow()), now, { complete, env: {} });
    const run = out.runs[0]!;
    expect(run.summary).toBe("神南の1LDKは月9.2万円（3件）。");
    expect(inputs[0]).toContain("調べ終えました。");
    const turnYen = ((1_000 * 0.1 + 1_000 * 0.3) / 1_000_000) * 150;
    const summaryYen = ((1_000 * 0.1 + 100 * 0.3) / 1_000_000) * 150;
    expect(run.yen).toBeCloseTo(turnYen + summaryYen, 8);
    expect(out.session.desk.workflows[0]?.runs?.[0]?.yen).toBeCloseTo(turnYen + summaryYen, 8);
    expect(out.tokensUsed).toBe(110);
    const mail = clockReportMail(out.session, run);
    expect(mail.text).toContain("調査の要約\n神南の1LDKは月9.2万円（3件）。");
    expect(mail.text).toContain("調べ終えました。");
    expect(mail.text).toContain("要約を含む");
  });

  it("要約に失敗しても回は落とさず、メールは今まで通りの本文になる", async () => {
    const complete: ChatComplete = async ({ messages }) => {
      if (String(messages[0]?.content).includes("報告メール用の要約")) throw new Error("ai down");
      return { content: "相場は月9.2万円でした。", toolCalls: [], tokens: 10, usage: { input: 1_000, output: 1_000 } };
    };
    const out = await runClock(withFlow(flow()), now, { complete, env: {} });
    const run = out.runs[0]!;
    expect(run.summary).toBeUndefined();
    const mail = clockReportMail(out.session, run);
    expect(mail.text).toContain("相場は月9.2万円でした。");
    expect(mail.text).not.toContain("調査の要約");
  });

  it("実行しなかった回は件名で分かる", async () => {
    const out = await runClock(withFlow(flow({ runs: [{ at: now - 2 * HOUR, yen: 20 }] })), now, { complete: null, env: {} });
    expect(clockReportMail(out.session, out.runs[0]!).subject).toBe("【fudo】定点観測：実行できませんでした");
  });
});
