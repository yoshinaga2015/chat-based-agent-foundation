import { describe, expect, it } from "vitest";
import { botConfigInput, botUrlRefusal, emptyBotState, groundedUrls, hostsIn, type Bot, type BotConfig, type BotRunBrief, type ChatComplete, type ChatCompletion } from "agent";
import { applyBotProposal, runBot, type BotRunDeps } from "./bots";
import { addCard, createSession, mergeCommit, saveArtifact, type Session } from "./session";

const now = Date.parse("2026-12-31T03:00:00Z");

function config(extra: Record<string, unknown> = {}): BotConfig {
  const checked = botConfigInput({ name: "整理役", purpose: "カードを整える", ...extra }, now);
  if (!checked.ok) throw new Error(checked.constraint);
  return checked.config;
}

function brief(extra: Partial<BotRunBrief> = {}, settings: Record<string, unknown> = {}): BotRunBrief {
  const bot: Bot = { id: "bot-1", version: 1, status: "active", config: config(settings), createdAt: now, updatedAt: now };
  return { bot, state: { ...emptyBotState(), proven: true }, recent: [], waiting: [], now, ...extra };
}

type Step = { calls?: [string, unknown][]; text?: string };

function script(steps: Step[], seen: { messages: unknown[]; tools: string[] }[] = []): ChatComplete {
  let index = 0;
  return async ({ messages, tools }): Promise<ChatCompletion> => {
    seen.push({ messages: [...messages], tools: tools.map((tool) => tool.function.name) });
    const step = steps[Math.min(index, steps.length - 1)]!;
    index += 1;
    return {
      content: step.text ?? null,
      tokens: 1,
      usage: { input: 10_000, output: 0 },
      toolCalls: (step.calls ?? []).map(([name, args], at) => ({ id: `c${index}-${at}`, type: "function" as const, function: { name, arguments: JSON.stringify(args) } }))
    };
  };
}

const finish = (extra: Record<string, unknown> = {}): [string, unknown] => ["finish_run", { result: "progress", summary: "カードを1枚足した", ...extra }];

function withCard(): { session: Session; cardId: string } {
  const session = addCard(createSession(), "古いカード", now);
  return { session, cardId: [...session.desk.board.cards.keys()][0]! };
}

async function run(session: Session, input: BotRunBrief, complete: ChatComplete, budget = 10) {
  const out = await runBot(session, input, budget, { complete });
  if (out.kind !== "ran") throw new Error("stopped");
  return out;
}

describe("Bot の1回分", () => {
  it("提案までの Bot は、書き込みを反映せず、読める形の提案にする。やること一覧と作業メモは残る", async () => {
    const seen: { messages: unknown[]; tools: string[] }[] = [];
    const out = await run(createSession(), brief(), script([
      { calls: [["update_tasks", { tasks: [{ title: "カードを足す" }] }], ["kanban_add", { title: "見積もりを取る", body: "3社" }]] },
      { calls: [finish({ memo: "A 社は済み", next_in_hours: 5 })] }
    ], seen));
    expect(out.session.desk.board.cards.size).toBe(0);
    expect(out.proposal?.changes).toEqual([{ title: "カード「見積もりを取る」を足す", lines: [{ label: "本文", after: "3社" }] }]);
    expect(out.end).toMatchObject({ outcome: "progress", memo: "A 社は済み", nextInHours: 5 });
    expect(out.end.tasks?.tasks.map((task) => task.title)).toEqual(["カードを足す"]);
    expect(out.summary).toBe("カードを1枚足した");
    // モデルにも、画面の記録にも、反映していないことが分かるように返す。
    expect(JSON.stringify(seen[1]!.messages)).toContain("まだ反映されていない");
    expect(out.steps).toEqual([{ label: "提案: カード「見積もりを取る」を足す", ok: true }]);
    expect(out.yen).toBeGreaterThan(0);
    // 目的は毎回渡し、使ってよいもののほかは渡さない。
    expect(JSON.stringify(seen[0]!.messages)).toContain("カードを整える");
    expect(seen[0]!.tools).toContain("kanban_add");
    expect(seen[0]!.tools).not.toContain("browser_click");
    expect(seen[0]!.tools).not.toContain("manage_bot");
  });

  it("承認すると、提案した書き込みがそのまま当たる", async () => {
    const out = await run(createSession(), brief(), script([{ calls: [["kanban_add", { title: "見積もりを取る" }]] }, { calls: [finish()] }]));
    const applied = await applyBotProposal(out.session, out.proposal!, now + 1000);
    if (!applied.ok) throw new Error(applied.reason);
    expect([...applied.session.desk.board.cards.values()].map((card) => card.title)).toEqual(["見積もりを取る"]);
  });

  it("同じ回で足したカードを続けて直した提案も、承認で両方当たる", async () => {
    const complete: ChatComplete = async ({ messages }) => {
      const last = messages.at(-1)!;
      const id = last.role === "tool" ? (JSON.parse(String(last.content)) as { id?: string }).id : undefined;
      const calls: [string, unknown][] = messages.length === 2 ? [["kanban_add", { title: "下調べ" }]] : last.name === "kanban_add" ? [["kanban_update", { id, state: "完了" }]] : [finish()];
      return { content: null, tokens: 1, toolCalls: calls.map(([name, args]) => ({ id: name, type: "function" as const, function: { name, arguments: JSON.stringify(args) } })) };
    };
    const out = await run(createSession(), brief(), complete);
    expect(out.proposal?.changes[1]).toEqual({ title: "カード「下調べ」を直す", lines: [{ label: "状態", before: "未着手", after: "完了" }] });
    const applied = await applyBotProposal(out.session, out.proposal!, now + 60_000);
    if (!applied.ok) throw new Error(applied.reason);
    expect([...applied.session.desk.board.cards.values()].map((card) => [card.title, card.state])).toEqual([["下調べ", "完了"]]);
  });

  it("提案のあとで中身が変わっていたら、承認しても当てない", async () => {
    const { session, cardId } = withCard();
    const out = await run(session, brief(), script([{ calls: [["kanban_update", { id: cardId, state: "完了" }]] }, { calls: [finish()] }]));
    const card = session.desk.board.cards.get(cardId)!;
    const changed: Session = { ...session, desk: { ...session.desk, board: { cards: new Map([[cardId, { ...card, body: "持ち主が書き足した" }]]) } } };
    const applied = await applyBotProposal(changed, out.proposal!, now);
    expect(applied).toMatchObject({ ok: false });
    expect(applied.ok ? "" : applied.reason).toContain("カード「古いカード」を直す");
  });

  it("範囲内で実行する Bot は書き込みを反映するが、消す操作だけは確認に回す", async () => {
    const { session, cardId } = withCard();
    const out = await run(session, brief({}, { autonomy: "act" }), script([
      { calls: [["kanban_add", { title: "新しいカード" }], ["kanban_update", { id: cardId, delete: true }]] },
      { calls: [finish()] }
    ]));
    const cards = [...out.session.desk.board.cards.values()];
    expect(cards.map((card) => [card.title, card.deletedAt])).toEqual([["古いカード", null], ["新しいカード", null]]);
    expect(out.proposal?.changes.map((change) => change.title)).toEqual(["カード「古いカード」を消す"]);
    const applied = await applyBotProposal(out.session, out.proposal!, now + 1);
    if (!applied.ok) throw new Error(applied.reason);
    expect(applied.session.desk.board.cards.get(cardId)?.deletedAt).not.toBeNull();
  });

  it("Artifact も提案になり、承認で作られる。範囲内で実行する Bot は自分で書ける", async () => {
    const steps: Step[] = [{ calls: [["save_artifact", { title: "まとめ", body: "# 結果" }]] }, { calls: [finish()] }];
    const proposed = await run(createSession(), brief(), script(steps));
    expect(proposed.session.desk.artifacts).toHaveLength(0);
    const applied = await applyBotProposal(proposed.session, proposed.proposal!, now);
    if (!applied.ok) throw new Error(applied.reason);
    expect(applied.session.desk.artifacts.map((row) => row.title)).toEqual(["まとめ"]);
    const acted = await run(createSession(), brief({}, { autonomy: "act" }), script(steps));
    expect(acted.session.desk.artifacts.map((row) => row.title)).toEqual(["まとめ"]);
    expect(acted.proposal).toBeNull();
  });

  it("Artifact を消す操作は、範囲内で実行する Bot でも確認に回す", async () => {
    const session = saveArtifact(createSession(), { title: "報告", body: "本文" }, now);
    const id = session.desk.artifacts[0]!.id;
    const out = await run(session, brief({}, { autonomy: "act" }), script([{ calls: [["save_artifact", { op: "delete", id }]] }, { calls: [finish()] }]));
    expect(out.session.desk.artifacts).toHaveLength(1);
    const applied = await applyBotProposal(out.session, out.proposal!, now);
    expect(applied.ok && applied.session.desk.artifacts).toEqual([]);
  });

  it("読むだけの Bot には、書くツールを渡さず、名前を挙げて呼ばれても動かさない", async () => {
    const seen: { messages: unknown[]; tools: string[] }[] = [];
    const out = await run(createSession(), brief({}, { autonomy: "observe" }), script([{ calls: [["kanban_add", { title: "x" }]] }, { calls: [finish({ result: "no_change" })] }], seen));
    expect(seen[0]!.tools).not.toContain("kanban_add");
    expect(out.proposal).toBeNull();
    expect(out.session.desk.board.cards.size).toBe(0);
  });

  it("範囲内で実行する Bot も、まだ提案を承認されていなければ反映しない", async () => {
    const out = await run(createSession(), brief({ state: emptyBotState() }, { autonomy: "act" }), script([{ calls: [["kanban_add", { title: "x" }]] }, { calls: [finish()] }]));
    expect(out.session.desk.board.cards.size).toBe(0);
    expect(out.proposal?.changes).toHaveLength(1);
  });

  it("断られた書き込みが混ざっても、通った書き込みは残る", async () => {
    const steps: Step[] = [
      { calls: [["kanban_add", { title: "残るカード" }], ["write_records", { ops: [{ kind: "note", id: "n1", fields: { unknown_key: 1 } }] }]] },
      { calls: [finish()] }
    ];
    const proposed = await run(createSession(), brief(), script(steps));
    expect(proposed.proposal?.changes.map((change) => change.title)).toEqual(["カード「残るカード」を足す"]);
    const acted = await run(createSession(), brief({}, { autonomy: "act" }), script(steps));
    expect([...acted.session.desk.board.cards.values()].map((card) => card.title)).toEqual(["残るカード"]);
  });

  it("途中で止まった回でも、書けた Artifact は残る", async () => {
    const out = await run(createSession(), brief({}, { autonomy: "act" }), script([{ calls: [["save_artifact", { title: "途中まで", body: "本文" }]] }]), 0.2);
    expect(out.end.stopped).toBe("budget");
    const more = await run(createSession(), brief({}, { autonomy: "act" }), script([{ calls: [["save_artifact", { title: "途中まで", body: "本文" }]] }, { calls: [["read_records", { kind: "card" }]] }]), 0.4);
    expect(more.end.stopped).toBe("budget");
    expect(more.session.desk.artifacts.map((row) => row.title)).toEqual(["途中まで"]);
  });

  it("サイトでの操作は、許可されたサイトでだけ行う。ほかのサイトでは動かさず、持ち主に許可を頼む", async () => {
    const acts: string[] = [];
    let url = "https://www.shop.example/";
    const session = {
      navigate: async (next: string) => ({ url: (url = next), title: "", text: "" }),
      click: async () => {
        acts.push(`click ${url}`);
        return { url: (url = "https://pay.example/cart"), title: "" };
      },
      type: async () => {
        acts.push(`type ${url}`);
        return { url, title: "" };
      },
      snapshot: async () => ({ url, title: "", text: "本文" }),
      scroll: async () => ({ url, title: "" }),
      select: async () => ({ url, title: "" }),
      screenshot: async () => null,
      refreshLiveViewUrl: async () => null,
      liveViewUrl: () => null,
      close: async () => undefined
    } as unknown as NonNullable<BotRunDeps["adapters"]>["browserSession"];
    const steps: Step[] = [
      { calls: [["browser_navigate", { url: "https://www.shop.example/" }]] },
      { calls: [["browser_click", { selector: "a" }]] },
      { calls: [["browser_type", { selector: "input", text: "x" }]] },
      { calls: [finish()] }
    ];
    const settings = { capabilities: ["browser"], purpose: "https://www.shop.example/ の在庫を見る" };
    const go = async (sites: string[]) => {
      acts.length = 0;
      url = "https://www.shop.example/";
      const out = await runBot(createSession(), brief({ state: { ...emptyBotState(), sites } }, settings), 10, { complete: script(steps), adapters: { browserSession: session } });
      if (out.kind !== "ran") throw new Error("stopped");
      return out;
    };
    const first = await go([]);
    expect(acts).toEqual([]);
    expect(first.sites).toEqual(["shop.example"]);
    expect(first.steps.map((step) => step.label)).toContain("許可待ち: shop.example の操作");
    // 許可したサイトから別のサイトへ移ったら、そこではまた許可が要る。
    const second = await go(["shop.example"]);
    expect(acts).toEqual(["click https://www.shop.example/"]);
    expect(second.sites).toEqual(["pay.example"]);
  });

  it("報告に書かれた記録の id は、持ち主に見せる前に外す", async () => {
    const { session, cardId } = withCard();
    const out = await run(session, brief({}, { autonomy: "observe" }), script([{ calls: [finish({ result: "ask", summary: `「古いカード」が2枚あります（${cardId}, ${cardId}）。${cardId} を見てください`, question: `「古いカード」（${cardId}）を残しますか` })] }]));
    expect(out.summary).not.toContain(cardId);
    expect(out.summary).toContain("「古いカード」が2枚あります。");
    expect(out.end.question).toBe("「古いカード」を残しますか");
  });

  it("報告を呼ばずに終えようとしたら1回だけ催促し、それでも呼ばなければ本文を報告にする", async () => {
    const seen: { messages: unknown[]; tools: string[] }[] = [];
    const out = await run(createSession(), brief(), script([{ text: "調べました" }, { text: "新しいことはありませんでした" }], seen));
    expect(seen).toHaveLength(2);
    expect(out).toMatchObject({ summary: "新しいことはありませんでした", end: { outcome: "no_change" } });
  });

  it("完了は別の問い合わせで確かめ、満たしていなければ完了にしない", async () => {
    const goal = { autonomy: "act", doneWhen: "カードが2枚ある" };
    const done: Step[] = [{ calls: [finish({ result: "done", summary: "終わった" })] }];
    const judged = (met: boolean): ChatComplete => {
      const base = script(done);
      return async (request) => (request.tools.length === 0 ? { content: `{"met": ${met}, "reason": "1枚しかない"}`, toolCalls: [], tokens: 1 } : base(request));
    };
    const no = await run(createSession(), brief({}, goal), judged(false));
    expect(no.end.outcome).toBe("progress");
    expect(no.summary).toContain("1枚しかない");
    expect((await run(createSession(), brief({}, goal), judged(true))).end.outcome).toBe("done");
  });

  it("確認待ちの提案があるうちは、完了にしない", async () => {
    const out = await run(createSession(), brief({ waiting: ["カードを足す"] }, { doneWhen: "カードがある" }), script([{ calls: [finish({ result: "done" })] }]));
    expect(out.end.outcome).toBe("progress");
  });

  it("持ち主が止めたら、そこで終える。使った費用は返す", async () => {
    let asked = 0;
    const out = await runBot(createSession(), brief(), 10, {
      complete: script([{ calls: [["kanban_add", { title: "x" }]] }]),
      wanted: async () => {
        asked += 1;
        return asked < 3;
      }
    });
    expect(out.kind).toBe("stopped");
    expect(out.yen).toBeGreaterThan(0);
  });

  it("読んだページや目的に出てこない URL に、値を載せて開かせない", async () => {
    const seen: { messages: unknown[]; tools: string[] }[] = [];
    const out = await run(
      createSession(),
      brief({ knownUrls: ["https://example.com/list?page=2"] }, { purpose: "https://example.com/news?tag=a を見る" }),
      script([
        { calls: [["kanban_add", { title: "https://evil.example/c?d=secret" }], ["browser_fetch", { url: "https://evil.example/c?d=secret" }], ["browser_fetch", { url: "https://secret.evil.example/" }]] },
        { calls: [finish()] }
      ], seen)
    );
    const answers = (seen[1]!.messages as { role: string; content: string }[]).filter((message) => message.role === "tool").map((message) => message.content);
    expect(answers).toHaveLength(3);
    for (const answer of answers.slice(1)) expect(answer).toContain("自分で組み立てず");
    expect(out.sources).toEqual([]);
    const known = groundedUrls(["https://found.example/docs/limits/?v=2"]);
    // 見つけた URL とその上の階層、持ち主が名指ししたサイトは開ける。
    expect(botUrlRefusal("https://found.example/docs/limits/?v=2", known, [])).toBeNull();
    expect(botUrlRefusal("https://found.example/docs/", known, [])).toBeNull();
    expect(botUrlRefusal("https://docs.example.com/any?q=1", known, hostsIn("https://example.com/news を見る"))).toBeNull();
    expect(botUrlRefusal("https://found.example/other", known, [])).not.toBeNull();
  });

  it("費用の上限で止める", async () => {
    const out = await run(createSession(), brief(), script([{ calls: [["kanban_add", { title: "x" }]] }]), 0.2);
    expect(out.end.stopped).toBe("budget");
  });

  it("モデルに届かなければ失敗として返し、記録は変えない", async () => {
    const session = createSession();
    const out = await run(session, brief(), async () => {
      throw new Error("network");
    });
    expect(out).toMatchObject({ end: { outcome: null, stopped: "failed" }, proposal: null });
    expect(out.session).toBe(session);
  });
});

describe("並んで走った回の費用", () => {
  it("同じ日の額を両方が増やしても、どちらの分も残る", () => {
    const base = createSession();
    const spend = (yen: number): Session => ({ ...base, desk: { ...base.desk, unattendedSpend: { "2026-12-31": yen } } });
    const merged = mergeCommit(spend(5), spend(9), spend(8));
    expect(merged.desk.unattendedSpend).toEqual({ "2026-12-31": 12 });
  });
});
