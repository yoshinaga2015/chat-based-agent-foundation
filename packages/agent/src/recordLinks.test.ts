import { afterEach, describe, expect, it } from "vitest";
import { installDomainPack, resetDomainPack, type DomainPack } from "./domain";
import { emptyLedger } from "./ledger";
import { groundRecordLinks, RECORD_LINK_PROMPT, workspaceHref } from "./recordLinks";
import { systemPrompt } from "./toolDefs";
import { runLiveTurn } from "./turn";

const now = Date.parse("2026-12-10T00:00:00Z");

/** 書いた id を覚え、覚えた id だけ開く先を返すパック。 */
function pack(withLink = true): DomainPack {
  return {
    id: "links",
    empty: () => ({ ids: [] as string[] }),
    dump: () => ({ dialogue: {}, files: [] }),
    load: () => ({ ids: [] }),
    calcNames: [],
    calcs: () => new Map(),
    records: {
      kinds: ["item"],
      commit: (state, ops) => ({ ok: true, state: { ids: [...((state as { ids?: string[] })?.ids ?? []), ...ops.map((op) => op.id)] } }),
      ...(withLink
        ? { link: (state: unknown, _kind: string, id: string) => ((state as { ids?: string[] })?.ids ?? []).includes(id) ? { title: id, label: "開く", target: `item:${id}` } : null }
        : {})
    }
  };
}

afterEach(() => resetDomainPack());

describe("本文の記録へのリンク", () => {
  it("在る記録だけをリンクにし、無い記録と画面のリンクの直書きは文字に戻す", () => {
    const resolve = (kind: string, id: string) => (kind === "item" && id === "a1" ? { title: "a1", label: "開く", target: "item:a1" } : null);
    const out = groundRecordLinks("[傘](record:item/a1) と [靴](record:item/zz) と [鞄](#workspace=item%3Ab1) と ![図](record:item/a1)", resolve);
    expect(out.text).toBe(`[傘](${workspaceHref("item:a1")}) と 靴 と 鞄 と ![図](record:item/a1)`);
    expect(out).toMatchObject({ linked: 1, removed: 2 });
    expect(groundRecordLinks("[傘](record:item/a1)", undefined).text).toBe("傘");
  });

  it("このターンで作った記録にも、確定した状態で確かめてリンクを張る", async () => {
    installDomainPack(pack());
    let round = 0;
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "a1 を作って",
      browserHostAllow: [],
      domain: { ids: [] },
      complete: async () => {
        round += 1;
        if (round === 1) {
          return {
            content: null,
            toolCalls: [{ id: "1", type: "function" as const, function: { name: "write_records", arguments: JSON.stringify({ ops: [{ kind: "item", id: "a1", fields: { x: 1 } }] }) } }],
            tokens: 1
          };
        }
        return { content: "[傘](record:item/a1) を作りました。[靴](record:item/b9) はありません。", toolCalls: [], tokens: 1 };
      }
    });
    expect(turn.text).toBe(`[傘](${workspaceHref("item:a1")}) を作りました。靴 はありません。`);
  });

  it("開く先を持つパックだけ、書き方をシステムプロンプトに足す", () => {
    installDomainPack(pack(true));
    expect(systemPrompt()).toContain(RECORD_LINK_PROMPT);
    installDomainPack(pack(false));
    expect(systemPrompt()).not.toContain(RECORD_LINK_PROMPT);
  });
});
