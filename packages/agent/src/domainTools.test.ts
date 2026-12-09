import { afterEach, describe, expect, it } from "vitest";
import type { ChatMessage } from "./chat";
import { installDomainPack, resetDomainPack, type DomainPack } from "./domain";
import { emptyLedger } from "./ledger";
import { runLiveTurn } from "./turn";

const now = Date.parse("2026-12-10T00:00:00Z");

/** 結果に大きな当て込みを持ち、モデルには要約だけを見せるツール。 */
const pack: DomainPack = {
  id: "tools",
  empty: () => ({ applied: [] as string[] }),
  dump: () => ({ dialogue: {}, files: [] }),
  load: () => ({ applied: [] }),
  calcNames: [],
  calcs: () => new Map(),
  tools: [
    {
      name: "tidy_items",
      description: "項目を整える",
      parameters: { type: "object", properties: {} },
      activity: { kind: "other", running: "整えています", ok: "整えた", fail: "整えられなかった" },
      async run() {
        return { ok: true, changed: 2, apply: ["a1", "a2"], bulky: "x".repeat(5000) };
      },
      forModel(result) {
        const row = result as { ok: boolean; changed: number };
        return { ok: row.ok, changed: row.changed };
      }
    }
  ],
  rememberToolResult(state, name, result) {
    if (name !== "tidy_items") return state;
    return { applied: [...(state as { applied: string[] }).applied, ...(result as { apply: string[] }).apply] };
  }
};

afterEach(() => resetDomainPack());

describe("パックのツールの、モデルに見せる形", () => {
  it("モデルには forModel の要約だけを渡し、状態にはもとの結果を当てる", async () => {
    installDomainPack(pack);
    const seen: ChatMessage[][] = [];
    let round = 0;
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      domain: { applied: [] },
      now,
      userText: "整えて",
      complete: async ({ messages }) => {
        seen.push(messages);
        round += 1;
        if (round === 1) {
          return { content: null, toolCalls: [{ id: "1", type: "function", function: { name: "tidy_items", arguments: "{}" } }], tokens: 1 };
        }
        return { content: "整えました。", toolCalls: [], tokens: 1 };
      }
    });
    const toolMessage = seen[1]?.find((message) => message.role === "tool");
    expect(String(toolMessage?.content)).toContain('"changed":2');
    expect(String(toolMessage?.content)).not.toContain("xxxxx");
    expect(turn.domain).toEqual({ applied: ["a1", "a2"] });
  });
});
