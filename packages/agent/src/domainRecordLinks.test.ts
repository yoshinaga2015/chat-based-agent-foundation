import { afterEach, describe, expect, it } from "vitest";
import { installDomainPack, resetDomainPack, type DomainPack } from "./domain";
import { emptyLedger } from "./ledger";
import { runLiveTurn } from "./turn";

const now = Date.parse("2026-12-10T00:00:00Z");

function linkingPack(): DomainPack {
  return {
    id: "links",
    empty: () => ({}),
    dump: () => ({ dialogue: {}, files: [] }),
    load: () => ({}),
    calcNames: [],
    calcs: () => new Map(),
    records: {
      kinds: ["item", "setting"],
      commit: (state) => ({ ok: true, state }),
      link: (_state, kind, id) => (kind === "item" ? { title: `記録 ${id}`, detail: id, label: "開く", target: `item:${id}` } : null)
    }
  };
}

function writing(ops: unknown[]) {
  let round = 0;
  return async () => {
    round += 1;
    if (round === 1) {
      return {
        content: null,
        toolCalls: [{ id: "1", type: "function" as const, function: { name: "write_records", arguments: JSON.stringify({ ops }) } }],
        tokens: 1
      };
    }
    return { content: "書きました。", toolCalls: [], tokens: 1 };
  };
}

afterEach(() => resetDomainPack());

describe("書き込んだ記録を開くカード", () => {
  it("確定した記録ごとに、パックが返す開く先のカードを出す。同じ記録は1枚、開く先のない記録には出さない", async () => {
    installDomainPack(linkingPack());
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "書いて",
      browserHostAllow: [],
      complete: writing([
        { kind: "item", id: "a1", fields: { x: 1 } },
        { kind: "item", id: "a1", fields: { y: 2 } },
        { kind: "setting", id: "s", fields: { z: 3 } },
        { kind: "item", id: "a2", fields: { x: 1 } }
      ])
    });
    const links = turn.uiParts.filter((part) => part.kind === "workspace_link");
    expect(links.map((part) => part.kind === "workspace_link" && part.target)).toEqual(["item:a1", "item:a2"]);
    expect(links[0]).toMatchObject({ title: "記録 a1", label: "開く", audience: "user" });
  });

  it("パックが link を持たなければ、カードを出さない", async () => {
    const pack = linkingPack();
    installDomainPack({ ...pack, records: { ...pack.records!, link: undefined } });
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      now,
      userText: "書いて",
      browserHostAllow: [],
      complete: writing([{ kind: "item", id: "a1", fields: { x: 1 } }])
    });
    expect(turn.uiParts.some((part) => part.kind === "workspace_link")).toBe(false);
  });
});
