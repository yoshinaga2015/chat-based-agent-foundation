import { afterEach, describe, expect, it } from "vitest";
import { installDomainPack, resetDomainPack, type DomainPack } from "./domain";
import { emptyLedger } from "./ledger";
import { groundRecordLinks, RECORD_LINK_PROMPT, workspaceHref, nameRecordIds, nameRecordLinks, plainRecordLinks } from "./recordLinks";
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

describe("名前の代わりに id を書いた記録のリンク", () => {
  const titleOf = (kind: string, id: string) => (kind === "item" && id === "p8" ? "北の部屋" : null);

  it("名前のすぐ後ろなら消し、そうでなければ題にする。名前を書いたリンクはそのまま", () => {
    expect(nameRecordLinks("北の部屋[p8](record:item/p8)の費用", titleOf)).toBe("北の部屋の費用");
    expect(nameRecordLinks("まず[p8](record:item/p8)を見る", titleOf)).toBe("まず[北の部屋](record:item/p8)を見る");
    expect(nameRecordLinks("[p9](record:item/p9)を見る", titleOf)).toBe("を見る");
    expect(nameRecordLinks("[北](record:item/p8)を見る", titleOf)).toBe("[北](record:item/p8)を見る");
  });

  it("リンクにせずに書いた id も題にする。記録にない語と、行き先の中は触らない", () => {
    const find = (id: string) => titleOf("item", id);
    expect(nameRecordIds("[p8] の調査です。次は p8 と p9", find)).toBe("「北の部屋」の調査です。次は 「北の部屋」と p9");
    expect(nameRecordIds("北の部屋（p8）と北の部屋p8の費用", find)).toBe("北の部屋と北の部屋の費用");
    expect(nameRecordIds("[北](record:item/p8) https://a.example/p8 step8 [p8](#workspace=item%3Ap8)", find)).toBe("[北](record:item/p8) https://a.example/p8 step8 [p8](#workspace=item%3Ap8)");
  });

  it("リンクを開けない所では、名前だけにする", () => {
    expect(plainRecordLinks("[北](record:item/p8)と[p8](record:item/p8)", titleOf)).toBe("北と北の部屋");
  });
});
