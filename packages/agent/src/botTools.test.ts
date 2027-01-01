import { describe, expect, it } from "vitest";
import { botConfigInput, type Bot, type BotStatus } from "./bots";
import { manageBotTool, type BotBrief, type BotOp } from "./botTools";

const now = Date.parse("2026-12-31T00:00:00Z");

function brief(status: BotStatus): BotBrief {
  const checked = botConfigInput({ name: "見張り", purpose: "更新を見る" }, now);
  if (!checked.ok) throw new Error(checked.constraint);
  const bot: Bot = { id: "bot-1", version: 1, status, config: checked.config, createdAt: now, updatedAt: now };
  return { bot, wakeAt: null, waiting: 0, last: null };
}

function call(args: Record<string, unknown>, bots: readonly BotBrief[] | undefined = []): { result: Record<string, unknown>; ops: BotOp[] } {
  const ops: BotOp[] = [];
  const result = manageBotTool({ ...(bots ? { bots } : {}), now }, (op) => ops.push(op), args, () => "bot-new") as Record<string, unknown>;
  return { result, ops };
}

describe("manage_bot", () => {
  it("何をするかを書き忘れても、名前と目的があれば下書きを作る。id があるか、目的がなければ断る", () => {
    const made: BotOp[] = [];
    const push = (op: BotOp) => made.push(op);
    expect(manageBotTool({ bots: [], now: 0 }, push, { name: "見張り", purpose: "カードを見る" }, () => "bot-new")).toMatchObject({ ok: true, bot: { id: "bot-new" } });
    expect(made).toMatchObject([{ type: "create", id: "bot-new" }]);
    expect(manageBotTool({ bots: [], now: 0 }, push, { id: "bot-1", name: "見張り", purpose: "カードを見る" })).toMatchObject({ ok: false });
    expect(manageBotTool({ bots: [], now: 0 }, push, { name: "見張り" })).toMatchObject({ ok: false });
    expect(made).toHaveLength(1);
  });

  it("作るのは下書きだけで、書き込みは提案までにする", () => {
    const { result, ops } = call({ op: "create", name: "見張り", purpose: "更新を見る", schedule: { kind: "daily", hour: 8, minute: 0 }, done_when: "" });
    expect(ops).toMatchObject([{ type: "create", id: "bot-new", config: { autonomy: "propose", schedule: { kind: "daily", hour: 8 } } }]);
    expect(result).toMatchObject({ ok: true, bot: { id: "bot-new", name: "見張り" } });
  });

  it("顔は、言われなければほかの Bot と重ならないものにし、言われた色はそのまま使う", () => {
    const other = brief("active");
    const made = call({ op: "create", name: "整理役", purpose: "カードを整える" }, [other]).ops[0];
    if (made?.type !== "create") throw new Error("create ではない");
    expect(made.config.face.shape).not.toBe(other.bot.config.face.shape);
    expect(made.config.face.color).not.toBe(other.bot.config.face.color);
    expect(call({ op: "create", name: "整理役", purpose: "カードを整える", face: { color: "plum" } }, [other]).result).toMatchObject({ bot: { face: { color: "plum" } } });
  });

  it("何体かに聞けるのは有効な Bot だけ。外のページを読んだあとの言葉には印を付ける", () => {
    const ask = (bots: BotBrief[], more: { outside?: boolean } = {}) => {
      const ops: BotOp[] = [];
      const result = manageBotTool({ bots, now, ...more }, (op) => ops.push(op), { op: "ask", ids: ["bot-1"], text: "どう？" });
      return { result, ops };
    };
    expect(ask([brief("active")], { outside: true }).ops).toEqual([{ type: "ask", ids: ["bot-1"], text: "どう？", outside: true, turn: expect.stringMatching(/^m-/) }]);
    expect(ask([brief("draft")]).result).toMatchObject({ ok: false });
    expect(ask([{ ...brief("active"), held: true }]).result).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("有効にする、承認する、消す操作は無い", () => {
    for (const op of ["enable", "approve", "delete"]) {
      const out = call({ op, id: "bot-1" }, [brief("draft")]);
      expect(out.ops).toEqual([]);
      expect(out.result).toMatchObject({ ok: false });
    }
  });

  it("書かれていない項目は変えず、足りない目的や知らない id は断る", () => {
    expect(call({ op: "edit", id: "bot-1", purpose: "別の更新を見る" }, [brief("active")]).ops).toMatchObject([{ type: "edit", config: { name: "見張り", purpose: "別の更新を見る" } }]);
    expect(call({ op: "create", name: "x" }).result).toMatchObject({ ok: false, reason: "invalid_value" });
    expect(call({ op: "tell", id: "bot-9", text: "a" }, [brief("active")]).result).toMatchObject({ ok: false, reason: "record_not_found" });
  });

  it("止まっている Bot は動かせない。一覧を渡していない回では使えない", () => {
    expect(call({ op: "run", id: "bot-1" }, [brief("paused")]).result).toMatchObject({ ok: false });
    const ops: BotOp[] = [];
    expect(manageBotTool({ now }, (op) => ops.push(op), { op: "list" })).toMatchObject({ ok: false, reason: "unavailable" });
  });
});
