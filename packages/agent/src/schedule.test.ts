import { describe, expect, it } from "vitest";
import { createDesk, deskApplyTurn, deskFireDue, deskResolvePlan } from "./desk";
import { emptyLedger } from "./ledger";
import { capsInput, costYen, UNATTENDED_MODEL, unattendedCaps } from "./pricing";
import { BUDGET_STOP_TEXT, runLiveTurn, runTurn, TIME_STOP_TEXT } from "./turn";
import { mergeWorkflowBookkeeping, recordWorkflowRun, type Workflow } from "./workflow";

const now = Date.parse("2026-11-28T00:00:00Z");
const HOUR = 60 * 60 * 1000;
const skills = { "price-watch": { description: "価格の相場を調べる", body: "# 価格" } };

function register(args: Record<string, unknown>) {
  return runTurn({
    ledger: emptyLedger(),
    now,
    userText: "毎時調べて",
    skills,
    steps: [{ calls: [{ name: "schedule_task", args }] }]
  });
}

const valid = {
  name: "価格の定点観測",
  schedule: { kind: "interval", everyHours: 1 },
  skill: "price-watch",
  prompt: "渋谷の店で売る傘の価格相場を調べる"
};

describe("費用", () => {
  it("Gemma 4 は入力と出力を別の単価で円にする", () => {
    expect(costYen(UNATTENDED_MODEL, { input: 1_000_000, output: 1_000_000 })).toBeCloseTo(60, 6);
    expect(costYen("@cf/unknown/model", { input: 1, output: 1 })).toBeNull();
  });

  it("上限は既定値、配備の設定で上書き、不正な値は止める", () => {
    expect(unattendedCaps({})).toEqual({ perRunYen: 10, perDayYen: 20, perMonthYen: 300 });
    expect(unattendedCaps({ FUDO_UNATTENDED_YEN_PER_DAY: "50" }).perDayYen).toBe(50);
    expect(() => unattendedCaps({ FUDO_UNATTENDED_YEN_PER_RUN: "abc" })).toThrow();
  });

  it("持ち主が画面で決めた上限が、配備の設定より優先する", () => {
    const saved = { perRunYen: 5, perDayYen: 30, perMonthYen: 600 };
    expect(unattendedCaps({ FUDO_UNATTENDED_YEN_PER_DAY: "50" }, saved)).toEqual(saved);
    expect(unattendedCaps({ FUDO_UNATTENDED_YEN_PER_DAY: "50" }, null).perDayYen).toBe(50);
  });

  it("上限の入力は、整数で、1回 ≦ 1日 ≦ 1か月のときだけ受ける", () => {
    expect(capsInput({ perRunYen: 0, perDayYen: 0, perMonthYen: 0 })).toMatchObject({ ok: true });
    expect(capsInput({ perRunYen: 30, perDayYen: 20, perMonthYen: 300 })).toMatchObject({ ok: false });
    expect(capsInput({ perRunYen: 10, perDayYen: 400, perMonthYen: 300 })).toMatchObject({ ok: false });
    expect(capsInput({ perRunYen: 1.5, perDayYen: 20, perMonthYen: 300 })).toMatchObject({ ok: false });
    expect(capsInput({ perRunYen: 10, perDayYen: 20, perMonthYen: 100_001 })).toMatchObject({ ok: false });
    expect(capsInput({ perRunYen: "10", perDayYen: 20, perMonthYen: 300 })).toMatchObject({ ok: false });
    expect(capsInput(null)).toMatchObject({ ok: false });
  });
});

describe("無人のターン", () => {
  it("外へ届く操作と承認が要る操作を渡さず、質問しない指示を足す", async () => {
    let seen: string[] = [];
    let system = "";
    await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "回の頼みごと",
      unattended: true,
      complete: async ({ messages, tools }) => {
        seen = (tools ?? []).map((tool) => tool.function.name);
        system = String(messages[0]?.content ?? "");
        return { content: "終えました。", toolCalls: [], tokens: 5 };
      }
    });
    const denied = ["propose_plan", "delete_item", "mcp_list_tools", "mcp_call", "mcp_configure", "run_agent", "run_code", "run_cli", "browser_request_handoff",
      "delegate_tasks", "schedule_task", "set_task_enabled", "manage_thread", "set_mail_sending", "save_skill", "write_skill_resource"];
    for (const name of denied) expect(seen).not.toContain(name);
    expect(seen).toContain("activate_skill");
    expect(system).toContain("【無人の実行】");
  });

  it("予算に届いた応答で止め、次を呼ばない", async () => {
    let calls = 0;
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "回の頼みごと",
      unattended: true,
      budget: { model: UNATTENDED_MODEL, yen: 1 },
      complete: async () => {
        calls += 1;
        return {
          content: null,
          toolCalls: [{ id: "1", type: "function", function: { name: "kanban_add", arguments: JSON.stringify({ id: "c1", title: "x" }) } }],
          tokens: 40_000,
          usage: { input: 0, output: 40_000 }
        };
      }
    });
    expect(calls).toBe(1);
    expect(turn.budgetStopped).toBe(true);
    expect(turn.text).toBe(BUDGET_STOP_TEXT);
  });

  it("時間の上限で止めたら、その旨を本文にして印を付ける", async () => {
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "回の頼みごと",
      unattended: true,
      elapsedMs: 600_000,
      complete: async () => ({ content: "呼ばれない", toolCalls: [], tokens: 1 })
    });
    expect(turn.timeStopped).toBe(true);
    expect(turn.text).toBe(TIME_STOP_TEXT);
  });

  it("利用者のいるターンは 3 分のまま", async () => {
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "x",
      elapsedMs: 180_000,
      complete: async () => ({ content: "呼ばれない", toolCalls: [], tokens: 1 })
    });
    expect(turn.timeStopped).toBe(true);
    expect(turn.text).toBe("時間の上限に達したため、ここまでで止めています。");
    expect(turn.text).not.toBe(TIME_STOP_TEXT);
  });

  it("単価の表にないモデルで予算を掛けると始めない", async () => {
    await expect(runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "x",
      budget: { model: "@cf/unknown/model", yen: 10 },
      complete: async () => ({ content: "x", toolCalls: [], tokens: 1 })
    })).rejects.toThrow("unpriced");
  });
});

describe("schedule_task", () => {
  it("登録は承認待ちになり、承認で有効な agent_turn のワークフローになる", async () => {
    const turn = register({ ...valid, max_runs: 3 });
    expect(turn.pendingWorkflow?.op).toBe("create");
    expect(turn.workflows).toHaveLength(0);
    expect(turn.pendingPlan).toContain("価格の定点観測");
    const pending = deskApplyTurn(createDesk(), turn);
    expect(pending.ledger.planPending).toBe(true);
    const approved = await deskResolvePlan(pending, "approve", now + 1);
    const flow = approved.workflows.find((item) => item.id === "価格の定点観測");
    expect(flow?.enabled).toBe(true);
    expect(flow?.steps[0]).toMatchObject({ type: "agent_turn", skill: "price-watch" });
    expect(flow?.end).toEqual({ maxRuns: 3 });
    expect(approved.pendingWorkflow).toBeNull();
    expect(approved.notice).toContain("登録しました");
  });

  it("却下では登録しない", async () => {
    const pending = deskApplyTurn(createDesk(), register(valid));
    const rejected = await deskResolvePlan(pending, "reject", now + 1);
    expect(rejected.workflows).toHaveLength(0);
    expect(rejected.pendingWorkflow).toBeNull();
  });

  it("一覧にないスキル、過去の期限、範囲外の回数を拒む", () => {
    expect(register({ ...valid, skill: "nope" }).pendingWorkflow).toBeNull();
    expect(register({ ...valid, until: "2026-11-01" }).pendingWorkflow).toBeNull();
    expect(register({ ...valid, max_runs: 0 }).pendingWorkflow).toBeNull();
  });

  it("期日で回を積み、周期を進める。同期の段は回さない", async () => {
    const approved = await deskResolvePlan(deskApplyTurn(createDesk(), register(valid)), "approve", now + 1);
    const early = deskFireDue(approved, now + HOUR / 2);
    expect(early.queued).toHaveLength(0);
    const due = deskFireDue(approved, now + HOUR + 1);
    expect(due.queued).toHaveLength(1);
    expect(due.queued[0]).toMatchObject({ skill: "price-watch", prompt: valid.prompt });
    const next = due.desk.workflows[0]?.schedule?.nextFireAt ?? 0;
    expect(next).toBeGreaterThan(now + HOUR + 1);
    expect(deskFireDue(due.desk, now + HOUR + 2).queued).toHaveLength(0);
  });
});

describe("deskFireDue", () => {
  it("無人のターンは 1 刻み 1 件。期日の古いほうを回し、もう一方は期日のまま残す", () => {
    const turnFlow = (id: string, nextFireAt: number): Workflow => ({
      id,
      name: id,
      enabled: true,
      schedule: { kind: "interval", everyHours: 1, nextFireAt },
      steps: [{ id: "turn", type: "agent_turn", skill: "price-watch", prompt: id }]
    });
    const out = deskFireDue({ ...createDesk(), workflows: [turnFlow("新しい", now - 10), turnFlow("古い", now - 20)] }, now);
    expect(out.queued.map((item) => item.workflowId)).toEqual(["古い"]);
    expect(out.desk.workflows.find((item) => item.id === "新しい")?.schedule?.nextFireAt).toBe(now - 10);
    expect(out.desk.workflows.find((item) => item.id === "古い")?.schedule?.nextFireAt).toBeGreaterThan(now);
  });
});

describe("set_task_enabled", () => {
  async function registered() {
    return deskResolvePlan(deskApplyTurn(createDesk(), register(valid)), "approve", now + 1);
  }
  function toggle(desk: Awaited<ReturnType<typeof registered>>, enabled: boolean) {
    return runTurn({
      ledger: desk.ledger,
      now: now + 2,
      userText: enabled ? "再開して" : "止めて",
      skills,
      workflows: desk.workflows,
      steps: [{ calls: [{ name: "set_task_enabled", args: { id: "価格の定点観測", enabled } }] }]
    });
  }

  it("停止はすぐ効き、再開は承認を通す", async () => {
    const desk = await registered();
    const paused = toggle(desk, false);
    expect(paused.workflows[0]?.enabled).toBe(false);
    expect(paused.pendingWorkflow ?? null).toBeNull();
    const stopped = deskApplyTurn(desk, paused);
    const resume = toggle(stopped, true);
    expect(resume.pendingWorkflow?.op).toBe("resume");
    expect(resume.workflows[0]?.enabled).toBe(false);
    const resumed = await deskResolvePlan(deskApplyTurn(stopped, resume), "approve", now + 3);
    expect(resumed.workflows[0]?.enabled).toBe(true);
    expect(resumed.notice).toContain("再開しました");
  });
});

describe("実行の記録", () => {
  const base: Workflow = {
    id: "w",
    name: "w",
    enabled: true,
    schedule: { kind: "interval", everyHours: 1, nextFireAt: now + HOUR },
    steps: [{ id: "turn", type: "agent_turn", skill: "price-watch", prompt: "p" }],
    end: { maxRuns: 2 }
  };

  it("回数に届いたら無効にする", () => {
    const once = recordWorkflowRun(base, { at: now, yen: 1 });
    expect(once.enabled).toBe(true);
    const twice = recordWorkflowRun(once, { at: now + HOUR, yen: 1 });
    expect(twice.enabled).toBe(false);
  });

  it("並んだ確定でも時計の記録と次の実行時刻を戻さない", () => {
    const fresher = recordWorkflowRun(
      { ...base, schedule: { kind: "interval", everyHours: 1, nextFireAt: now + 2 * HOUR }, threadId: "t9" },
      { at: now + HOUR, yen: 2 }
    );
    const spoken: Workflow = { ...base, enabled: true };
    const [merged] = mergeWorkflowBookkeeping([spoken], [fresher]);
    expect(merged?.schedule?.nextFireAt).toBe(now + 2 * HOUR);
    expect(merged?.runs).toEqual([{ at: now + HOUR, yen: 2 }]);
    expect(merged?.threadId).toBe("t9");
  });
});
