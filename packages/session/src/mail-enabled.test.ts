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
          kind: "price-inquiry" as const,
          subject: "指値の打診（北の戸建）",
          address: "seller@example.com",
          sentAt: 1,
          body: "希望額: 16000000円",
          audit: "件名: 指値の打診（北の戸建）　宛先: seller@example.com"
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
