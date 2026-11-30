import { upsertVaultLogin } from "agent";
import { describe, expect, it } from "vitest";
import { dialogueFromSession, dumpSession, loadSession, mergeStores } from "./blob";
import { createSession, viewOf } from "./session";

describe("vault の永続化", () => {
  it("封じたログインは dump と Workers の対話側に残り、画面にはオリジンだけ出す", async () => {
    const saved = await upsertVaultLogin(
      [],
      { origin: "https://example.com/login", username: "owner", password: "secret-value" },
      "vault-test-key-material-32bytes!!"
    );
    if (!Array.isArray(saved)) throw new Error("save");
    const base = createSession();
    const session = { ...base, desk: { ...base.desk, vault: saved } };
    const loaded = loadSession(dumpSession(session));
    expect(loaded.desk.vault).toEqual(saved);
    expect(JSON.stringify(loaded.desk.vault)).not.toContain("secret-value");
    const merged = mergeStores(dialogueFromSession(session), {
      notes: [],
      cards: [],
      skills: {},
      workflows: [],
      ran: [],
      files: []
    });
    expect(merged.desk.vault).toEqual(saved);
    const view = viewOf(loaded) as { vaultSites?: { origin: string; account?: string }[] };
    expect(view.vaultSites).toEqual([{ origin: "https://example.com", account: "owner" }]);
    expect(JSON.stringify(view)).not.toContain(saved[0]?.username ?? "sealed-user");
    expect(JSON.stringify(view)).not.toContain(saved[0]?.password ?? "sealed");
    expect(JSON.stringify(view)).not.toContain("secret-value");
  });
});
