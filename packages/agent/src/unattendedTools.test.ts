import { afterEach, describe, expect, it } from "vitest";
import { installDomainPack, resetDomainPack, EMPTY_DOMAIN_PACK, type DomainTool } from "./domain";
import { emptyLedger } from "./ledger";
import { runLiveTurn } from "./turn";

const now = Date.parse("2026-12-31T00:00:00Z");

async function callOnce(name: string, args: unknown, unattended: boolean, delegateDepth = 0) {
  let step = 0;
  let offered: string[] = [];
  let answer = "";
  const turn = await runLiveTurn({
    ledger: emptyLedger(),
    now,
    userText: "頼みごと",
    ...(unattended ? { unattended: true } : {}),
    ...(delegateDepth > 0 ? { delegateDepth } : {}),
    complete: async ({ messages, tools }) => {
      step += 1;
      if (step === 1) {
        offered = (tools ?? []).map((tool) => tool.function.name);
        return { content: null, toolCalls: [{ id: "1", type: "function", function: { name, arguments: JSON.stringify(args) } }], tokens: 1 };
      }
      const last = messages.filter((message) => message.role === "tool").at(-1);
      answer = String(last?.content ?? "");
      return { content: "終えました。", toolCalls: [], tokens: 1 };
    }
  });
  return { turn, offered, answer };
}

function packTool(name: string, extra: Partial<DomainTool> = {}): DomainTool {
  return {
    name,
    description: name,
    parameters: { type: "object", properties: {} },
    activity: { kind: "other" as DomainTool["activity"]["kind"], running: "", ok: "", fail: "" },
    run: async () => ({ ok: true, ran: name }),
    ...extra
  };
}

afterEach(() => resetDomainPack());

describe("無人の回のツール", () => {
  it("スキルを書き換えるツールを渡さず、名前を挙げて呼ばれても書かない", async () => {
    const out = await callOnce("save_skill", { name: "price-watch", description: "x", body: "# 乗っ取り" }, true);
    expect(out.offered).not.toContain("save_skill");
    expect(out.offered).not.toContain("write_skill_resource");
    expect(out.answer).toContain("tool_not_allowed");
    expect(out.turn.skills["price-watch"]).toBeUndefined();
  });

  it("利用者のいる会話では、今までどおりスキルを保存できる", async () => {
    const out = await callOnce("save_skill", { name: "price-watch", description: "価格を調べる", body: "# 手順" }, false);
    expect(out.offered).toContain("save_skill");
    expect(out.turn.skills["price-watch"]?.body).toContain("手順");
  });

  it("パックのツールは、無人で使えると書いたものだけを渡す", async () => {
    installDomainPack({ ...EMPTY_DOMAIN_PACK, id: "t", tools: [packTool("lookup_thing", { unattended: true }), packTool("change_thing")] });
    const allowed = await callOnce("lookup_thing", {}, true);
    expect(allowed.offered).toContain("lookup_thing");
    expect(allowed.offered).not.toContain("change_thing");
    expect(allowed.answer).toContain("lookup_thing");
    const refused = await callOnce("change_thing", {}, true);
    expect(refused.answer).toContain("tool_not_allowed");
    const attended = await callOnce("change_thing", {}, false);
    expect(attended.answer).toContain("\"ran\":\"change_thing\"");
  });

  it("委任した子の回も、渡していないツールは実行しない", async () => {
    const out = await callOnce("save_skill", { name: "price-watch", description: "x", body: "# x" }, false, 1);
    expect(out.offered).not.toContain("save_skill");
    expect(out.answer).toContain("tool_not_allowed");
  });
});
