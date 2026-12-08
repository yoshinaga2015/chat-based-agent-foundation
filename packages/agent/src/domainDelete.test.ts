import { afterEach, describe, expect, it } from "vitest";
import { installDomainPack, resetDomainPack, type DomainPack, type DomainRecordOp } from "./domain";
import { emptyLedger } from "./ledger";
import { toolDefs } from "./toolDefs";
import { runTurn } from "./turn";
import { createDesk } from "./desk";

const now = Date.parse("2026-12-08T00:00:00Z");

function packHolding(seen: DomainRecordOp[][]): DomainPack {
  return {
    id: "deletable",
    empty: () => ({}),
    dump: () => ({ dialogue: {}, files: [] }),
    load: () => ({}),
    calcNames: [],
    calcs: () => new Map(),
    records: {
      kinds: ["item"],
      deletable: ["item"],
      commit(state, ops) {
        seen.push([...ops]);
        if (ops.some((op) => op.delete)) return { ok: true, state: { held: ops[0]!.id }, held: `${ops[0]!.id} を消す` };
        return { ok: true, state };
      }
    }
  };
}

afterEach(() => resetDomainPack());

describe("パックの記録の削除", () => {
  it("delete_item の kind にパックの消せる種類を足す", () => {
    installDomainPack(packHolding([]));
    const def = toolDefs(createDesk().registries).find((d) => d.function.name === "delete_item");
    const kinds = (def?.function.parameters as { properties: { kind: { enum: string[] } } }).properties.kind.enum;
    expect(kinds).toEqual(["note", "thread_memo", "card", "skill", "workflow", "item"]);
  });

  it("delete_item と write_records の delete は、パックへ delete の書き込みとして渡り、承認待ちになる", () => {
    for (const call of [
      { name: "delete_item", args: { kind: "item", id: "a1" } },
      { name: "write_records", args: { ops: [{ kind: "item", id: "a1", delete: true }] } }
    ]) {
      const seen: DomainRecordOp[][] = [];
      installDomainPack(packHolding(seen));
      const turn = runTurn({ ledger: emptyLedger(), now, userText: "a1 を消して", steps: [{ calls: [call] }, { text: "承認待ちです。" }] });
      expect(seen[0]).toEqual([{ kind: "item", id: "a1", fields: {}, delete: true }]);
      expect(turn.toolLog[0]).toMatchObject({ ok: true, accepted: false, reason: "plan_pending" });
      expect(turn.pendingPlan).toBe("a1 を消す");
      expect(turn.ledger.planPending).toBe(true);
    }
  });
});
