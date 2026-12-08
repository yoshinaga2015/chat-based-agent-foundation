import { describe, expect, it } from "vitest";
import { deskAllowSend } from "agent";
import { dialogueFromSession, dumpSession, loadSession, mergeStores } from "./blob";
import { createSession } from "./session";

describe("対外送信の保存", () => {
  it("オンと送信記録は読み戻しでも残る", () => {
    const base = createSession();
    const session = {
      ...base,
      desk: deskAllowSend({
        ...base.desk,
        sends: [{
          kind: "inquiry",
          subject: "在庫について",
          address: "shop@example.com",
          sentAt: 1,
          body: "数量: 16000000個",
          audit: "件名: 在庫について　宛先: shop@example.com"
        }]
      }, true)
    };
    const loaded = loadSession(dumpSession(session));
    expect(loaded.desk.sendEnabled).toBe(true);
    expect(loaded.desk.sends).toHaveLength(1);
    expect(loaded.desk.sends[0]?.body).toContain("16000000");
    const merged = mergeStores(dialogueFromSession(session), {
      notes: [],
      cards: [],
      skills: {},
      workflows: [],
      ran: [],
      files: []
    });
    expect(merged.desk.sendEnabled).toBe(true);
    expect(merged.desk.sends[0]?.sentAt).toBe(1);
  });

  it("古い保存はオフのまま", () => {
    const blob = dumpSession(createSession());
    delete blob.sendEnabled;
    delete blob.sends;
    expect(loadSession(blob).desk.sendEnabled).toBe(false);
    expect(loadSession(blob).desk.sends).toEqual([]);
  });
});
