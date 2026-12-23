import { afterEach, describe, expect, it } from "vitest";
import { installDomainPack, resetDomainPack, type DomainPack } from "./domain";
import { emptyLedger } from "./ledger";
import { runLiveTurn } from "./turn";

const now = Date.parse("2026-12-23T00:00:00Z");
afterEach(() => resetDomainPack());

type Held = { pending: string | null };

function heldPack(): DomainPack {
  return {
    id: "held",
    empty: () => ({ pending: null }),
    dump: () => ({ dialogue: {}, files: [] }),
    load: () => ({ pending: null }),
    calcNames: [],
    calcs: () => new Map(),
    held: (state) => Boolean((state as Held).pending),
    rejectHeld: (state) => ({ state: { pending: null }, notice: `「${(state as Held).pending}」を取りやめました。` })
  };
}

describe("承認待ちのまま次の発話をしたとき", () => {
  it("承認カードが消えるなら、パックの承認待ちも取りやめ、そのことを返答に添える", async () => {
    installDomainPack(heldPack());
    const turn = await runLiveTurn({
      ledger: { ...emptyLedger(), planPending: true },
      domain: { pending: "基準の変更" },
      now,
      userText: "こんにちは",
      browserHostAllow: [],
      complete: async () => ({ content: "こんにちは。", toolCalls: [], tokens: 1 })
    });
    expect(turn.ledger.planPending).toBe(false);
    expect(turn.domain).toEqual({ pending: null });
    expect(turn.text).toBe("こんにちは。\n\n「基準の変更」を取りやめました。（承認されないまま次の発話に進んだため）");
  });
});

describe("パックが確定した変更の知らせ", () => {
  it("返答の末尾に添える", async () => {
    installDomainPack({
      id: "notice",
      empty: () => ({ value: 1 }),
      dump: () => ({ dialogue: {}, files: [] }),
      load: () => ({ value: 1 }),
      calcNames: [],
      calcs: () => new Map(),
      records: {
        kinds: ["setting"],
        commit: (_state, ops) => ({ ok: true, state: { value: ops[0]!.fields.value }, notice: "値を変えました。1 → 2。" }),
        read: () => ({ ok: true })
      }
    } as DomainPack);
    let call = 0;
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      domain: { value: 1 },
      now,
      userText: "値を2に",
      browserHostAllow: [],
      complete: async () => {
        call += 1;
        return call === 1
          ? { content: "", toolCalls: [{ id: "w1", type: "function", function: { name: "write_records", arguments: JSON.stringify({ ops: [{ kind: "setting", id: "a", fields: { value: 2 } }] }) } }], tokens: 1 }
          : { content: "変えました。", toolCalls: [], tokens: 1 };
      }
    });
    expect(turn.domain).toEqual({ value: 2 });
    expect(turn.text).toBe("変えました。\n\n値を変えました。1 → 2。");
  });
});

describe("断られた書き込みのあとで、パックのツールが書き込みを通したとき", () => {
  it("「保存されていません」を添えない", async () => {
    installDomainPack({
      id: "saved",
      empty: () => ({ notes: [] as string[] }),
      dump: () => ({ dialogue: {}, files: [] }),
      load: () => ({ notes: [] }),
      calcNames: [],
      calcs: () => new Map(),
      records: {
        kinds: ["setting"],
        commit: () => ({ ok: false, reason: "invalid_value", detail: { constraint: "ここでは書けない" } }),
        read: () => ({ ok: true })
      },
      tools: [{
        name: "add_note",
        description: "書き留める",
        parameters: { type: "object", properties: {} },
        activity: { kind: "ui", running: "書いています", ok: "書いた", fail: "書けなかった" },
        async run() {
          return { ok: true, saved: true };
        }
      }]
    } as DomainPack);
    let call = 0;
    const turn = await runLiveTurn({
      ledger: emptyLedger(),
      domain: { notes: [] },
      now,
      userText: "書き留めて",
      browserHostAllow: [],
      complete: async () => {
        call += 1;
        if (call === 1) return { content: "", toolCalls: [{ id: "w1", type: "function", function: { name: "write_records", arguments: JSON.stringify({ ops: [{ kind: "setting", id: "a", fields: { note: "x" } }] }) } }], tokens: 1 };
        if (call === 2) return { content: "", toolCalls: [{ id: "n1", type: "function", function: { name: "add_note", arguments: "{}" } }], tokens: 1 };
        return { content: "書き留めました。", toolCalls: [], tokens: 1 };
      }
    });
    expect(turn.text).toBe("書き留めました。");
  });
});
