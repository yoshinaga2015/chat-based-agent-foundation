import { afterEach, describe, expect, it } from "vitest";
import { installDomainPack, resetDomainPack, type DomainCommitContext, type DomainPack } from "./domain";
import { emptyLedger } from "./ledger";
import { runLiveTurn } from "./turn";

const now = Date.parse("2026-11-27T00:00:00Z");

function packSeeing(seen: DomainCommitContext[]): DomainPack {
  return {
    id: "pages",
    empty: () => ({}),
    dump: () => ({ dialogue: {}, files: [] }),
    load: () => ({}),
    calcNames: [],
    calcs: () => new Map(),
    records: {
      kinds: ["sample"],
      commit(state, _ops, _planPending, context) {
        seen.push(context);
        return { ok: true, state };
      }
    }
  };
}

afterEach(() => resetDomainPack());

describe("このターンで読んだページをパックの書き込みへ渡す", () => {
  it("browser_fetch の本文と開いた URL・最終 URL が、書き込みの点検と確定の両方に届く", async () => {
    const seen: DomainCommitContext[] = [];
    installDomainPack(packSeeing(seen));
    let round = 0;
    await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "周辺の家賃を調べて",
      browserHostAllow: [],
      browser: async (url) => ({ url, finalUrl: "https://suumo.jp/chintai/jnc_1/", markdown: "賃料 8.5万円 管理費 3000円", truncated: false }),
      complete: async () => {
        round += 1;
        if (round === 1) {
          return {
            content: null,
            toolCalls: [{ id: "1", type: "function", function: { name: "browser_fetch", arguments: JSON.stringify({ url: "https://suumo.jp/chintai/jnc_1/?bc=9" }) } }],
            tokens: 1
          };
        }
        if (round === 2) {
          return {
            content: null,
            toolCalls: [{ id: "2", type: "function", function: { name: "write_records", arguments: JSON.stringify({ ops: [{ kind: "sample", id: "p1", fields: { a: 1 } }] }) } }],
            tokens: 1
          };
        }
        return { content: "書きました。", toolCalls: [], tokens: 1 };
      }
    });
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((context) => context.pages.length === 2)).toBe(true);
    for (const context of seen) {
      expect(context.now).toBe(now);
      expect(context.pages.map((page) => page.url)).toEqual(["https://suumo.jp/chintai/jnc_1/?bc=9", "https://suumo.jp/chintai/jnc_1/"]);
      expect(context.pages[0]?.text).toBe("賃料 8.5万円 管理費 3000円");
    }
  });

  it("パックが上限を宣言したホストだけ、同じホストを続けて精読できる", async () => {
    installDomainPack({ ...packSeeing([]), fetchHostCaps: { "suumo.jp": 8 } });
    const urls = [1, 2, 3, 4].map((n) => `https://suumo.jp/chintai/jnc_${n}/`).concat([1, 2, 3].map((n) => `https://other.example/${n}`));
    let round = 0;
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "読んで",
      browserHostAllow: [],
      browser: async (url) => ({ url, markdown: `本文 ${url}`, truncated: false }),
      complete: async () => {
        const url = urls[round];
        round += 1;
        if (!url) return { content: "読みました。", toolCalls: [], tokens: 1 };
        return { content: null, toolCalls: [{ id: String(round), type: "function", function: { name: "browser_fetch", arguments: JSON.stringify({ url }) } }], tokens: 1 };
      }
    });
    const reasons = turn.toolLog.map((entry) => JSON.stringify(entry).includes("host_policy"));
    expect(reasons).toEqual([false, false, false, false, false, false, true]);
  });

  it("find は冒頭に入らない箇所の前後を返し、見つからない語は空にする", async () => {
    const row = (n: number) => `| ${n}.5万円 | 3LDK | 80m2 | [詳細を見る](https://suumo.jp/chintai/jnc_${n}/) |${" ".repeat(400)}`;
    const markdown = `${"ナビ ".repeat(3000)}| 専有面積 | 66m 2 | 建物種別 | 一戸建て |${" ".repeat(400)}${[1, 2, 3, 4, 5, 6, 7, 8].map(row).join("")}`;
    let round = 0;
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "読んで",
      browserHostAllow: [],
      browser: async (url) => ({ url, markdown, truncated: false }),
      complete: async () => {
        round += 1;
        if (round === 1) {
          return {
            content: null,
            toolCalls: [{ id: "1", type: "function", function: { name: "browser_fetch", arguments: JSON.stringify({ url: "https://suumo.jp/chintai/jnc_2/", find: ["建物種別", "敷金", "jnc_"] }) } }],
            tokens: 1
          };
        }
        return { content: "読みました。", toolCalls: [], tokens: 1 };
      }
    });
    const log = JSON.stringify(turn.toolLog);
    expect(log).toContain("建物種別 | 一戸建て");
    expect(log).toContain("\"term\":\"敷金\",\"hits\":[]");
    expect(log).toContain("jnc_6/");
    expect(log).not.toContain("jnc_7/");
  });
});
