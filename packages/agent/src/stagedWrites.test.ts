import { afterEach, describe, expect, it } from "vitest";
import { installDomainPack, resetDomainPack, type DomainPack } from "./domain";
import { emptyLedger } from "./ledger";
import { runLiveTurn } from "./turn";

const now = Date.parse("2026-11-27T00:00:00Z");
afterEach(() => resetDomainPack());

/** fields.bad を含む書き込みだけを弾き、確定した書き込みを rows に並べる。 */
function rowsPack(): DomainPack {
  return {
    id: "rows",
    empty: () => ({ rows: [] }),
    dump: () => ({ dialogue: {}, files: [] }),
    load: () => ({ rows: [] }),
    calcNames: [],
    calcs: () => new Map(),
    records: {
      kinds: ["sample"],
      commit(state, ops) {
        if (ops.some((op) => op.fields.bad)) return { ok: false, reason: "invalid_value", detail: { constraint: "bad は書けない" } };
        return { ok: true, state: { rows: [...(state as { rows: unknown[] }).rows, ...ops.map((op) => op.fields)] } };
      }
    }
  };
}

function write(fields: object, n: number) {
  return { content: null, toolCalls: [{ id: String(n), type: "function" as const, function: { name: "write_records", arguments: JSON.stringify({ ops: [{ kind: "sample", id: "p1", fields }] }) } }], tokens: 1 };
}

async function turnWith(calls: object[], answer: string) {
  installDomainPack(rowsPack());
  let round = 0;
  return runLiveTurn({
    ledger: emptyLedger(),
    domain: { rows: [] },
    now,
    userText: "調べて書いて",
    browserHostAllow: [],
    complete: async () => {
      const fields = calls[round];
      round += 1;
      return fields ? write(fields, round) : { content: answer, toolCalls: [], tokens: 1 };
    }
  });
}

describe("1件ずつ書く途中で弾かれたとき", () => {
  it("弾かれた書き込みだけを捨て、先に受け付けた書き込みは確定する", async () => {
    const turn = await turnWith([{ a: 1 }, { a: 2 }, { bad: true }], "2件を書きました。");
    expect(turn.operation.ok).toBe(true);
    expect(turn.domain).toEqual({ rows: [{ a: 1 }, { a: 2 }] });
    expect(turn.text).toBe("2件を書きました。");
  });

  it("弾かれたあとに書き直した分も、先の分と一緒に確定する", async () => {
    const turn = await turnWith([{ a: 1 }, { bad: true }, { a: 3 }], "書きました。");
    expect(turn.domain).toEqual({ rows: [{ a: 1 }, { a: 3 }] });
  });

  it("何も確定しなかったら、返答に保存されていないことを添える", async () => {
    const turn = await turnWith([{ bad: true }], "書きました。");
    expect(turn.operation.ok).toBe(false);
    expect(turn.text).toBe("書きました。\n\n書き込みは保存されていません（bad は書けない）。");
  });
});

describe("弾いた理由の言葉", () => {
  it("理由の言葉がない拒否には、直し方を足す", async () => {
    const { explainRejection } = await import("./turn");
    expect(explainRejection({ ok: false, reason: "record_not_found", detail: { id: "p9" } }).detail).toMatchObject({ constraint: "id「p9」 の記録がない。read_records（id を省く）で一覧の id を確かめてから書く" });
    expect(explainRejection({ ok: false, reason: "field_unknown", detail: { unknown: ["x", "y"] } }).detail).toMatchObject({ constraint: "書けない項目（x, y）がある。read_records の editable にある項目だけを書く" });
    const kept = { ok: false as const, reason: "invalid_value", detail: { constraint: "元の理由" } };
    expect(explainRejection(kept)).toBe(kept);
  });

  it("理由の言葉がない拒否で何も残らなかったら、返答の注記にも直し方が載る", async () => {
    installDomainPack({ ...rowsPack(), records: { kinds: ["sample"], commit: () => ({ ok: false, reason: "record_not_found", detail: { id: "p9" } }) } });
    let round = 0;
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      domain: { rows: [] },
      now,
      userText: "書いて",
      browserHostAllow: [],
      complete: async () => {
        round += 1;
        return round === 1 ? write({ a: 1 }, 1) : { content: "書きました。", toolCalls: [], tokens: 1 };
      }
    });
    expect(turn.text).toContain("書き込みは保存されていません（id「p9」 の記録がない。");
    expect(JSON.stringify(turn.toolLog)).toContain("id「p9」 の記録がない");
  });
});

describe("書き込みをしていないのに書き込んだと言い切る返答", () => {
  it("読むツールだけのターンで「登録しました」と書いたら、保存していないことを添える（#201）", async () => {
    const { withUnbackedSaveNote } = await import("./turn");
    const empty = { ops: [], domainOps: [], sessionOps: [] };
    expect(withUnbackedSaveNote("事例を台帳に登録しました。", { ...empty, okTools: ["web_search", "browser_navigate"] }))
      .toBe("事例を台帳に登録しました。\n\nこの返答では何も保存していません（書き込みをしていないため）。");
    expect(withUnbackedSaveNote("事例を台帳に登録しました。", { ...empty, okTools: ["kanban_add"] })).toBe("事例を台帳に登録しました。");
    expect(withUnbackedSaveNote("近所の傘の値段を調べました。", { ...empty, okTools: ["web_search"] })).toBe("近所の傘の値段を調べました。");
    // 直した・消したと言い切ったときも同じ。
    expect(withUnbackedSaveNote("メモを修正しました。", { ...empty, okTools: ["read_records"] })).toContain("この返答では何も保存していません");
    expect(withUnbackedSaveNote("メモを削除しました。", { ...empty, okTools: ["read_records"] })).toContain("この返答では何も保存していません");
  });

  it("確定する書き込みがあれば添えない", async () => {
    let round = 0;
    const turn = await (async () => {
      installDomainPack(rowsPack());
      return runLiveTurn({
        ledger: emptyLedger(),
        domain: { rows: [] },
        now,
        userText: "書いて",
        browserHostAllow: [],
        complete: async () => {
          round += 1;
          return round === 1 ? write({ a: 1 }, 1) : { content: "1件を登録しました。", toolCalls: [], tokens: 1 };
        }
      });
    })();
    expect(turn.text).toBe("1件を登録しました。");
  });
});
