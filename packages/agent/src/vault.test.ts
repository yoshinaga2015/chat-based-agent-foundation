import { describe, expect, it } from "vitest";
import {
  deleteVaultLogin,
  httpsOrigin,
  leavesVaultOrigin,
  openVaultLogin,
  redactSecrets,
  upsertVaultLogin,
  vaultLoginReport
} from "./vault";

const KEY = "vault-test-key-material-32bytes!!";

describe("vault", () => {
  it("https のオリジンだけを受け、パスは捨てる", () => {
    expect(httpsOrigin("https://example.com/login?x=1")).toBe("https://example.com");
    expect(httpsOrigin("http://example.com")).toBeNull();
    expect(httpsOrigin("not a url")).toBeNull();
  });

  it("封じた値を同じ鍵で開き、別オリジンの秘密は開かない", async () => {
    const saved = await upsertVaultLogin([], {
      origin: "https://example.com/login",
      username: "owner",
      password: "secret-value"
    }, KEY);
    expect(Array.isArray(saved)).toBe(true);
    if (!Array.isArray(saved)) return;
    expect(saved[0]?.account).toBe("owner");
    expect(saved[0]?.username.startsWith("vault:v2:")).toBe(true);
    expect(saved[0]?.password).not.toContain("secret-value");
    const opened = await openVaultLogin(saved, "https://example.com/other", KEY);
    expect(opened).toEqual({ origin: "https://example.com", username: "owner", password: "secret-value" });
    const other = await openVaultLogin(saved, "https://evil.example/phish", KEY);
    expect(other).toEqual({ error: "vault_missing" });
    expect(JSON.stringify(other)).not.toContain("secret-value");
  });

  it("暗号文を別オリジンや別フィールドへ移すと開かない", async () => {
    const saved = await upsertVaultLogin([], {
      origin: "https://example.com",
      username: "owner",
      password: "secret-value"
    }, KEY);
    if (!Array.isArray(saved)) throw new Error("save");
    const entry = saved[0];
    if (!entry) throw new Error("entry");
    const moved = await openVaultLogin([{ ...entry, origin: "https://evil.example" }], "https://evil.example", KEY);
    expect(moved).toEqual({ error: "vault_corrupt" });
    const swapped = await openVaultLogin(
      [{ ...entry, username: entry.password, password: entry.username }],
      "https://example.com",
      KEY
    );
    expect(swapped).toEqual({ error: "vault_corrupt" });
    const legacy = await openVaultLogin(
      [{ ...entry, username: entry.username.replace("vault:v2:", "vault:v1:"), password: entry.password.replace("vault:v2:", "vault:v1:") }],
      "https://example.com",
      KEY
    );
    expect(legacy).toEqual({ error: "vault_corrupt" });
    expect(JSON.stringify(moved)).not.toContain("secret-value");
  });

  it("鍵が違うと中身を返さない", async () => {
    const saved = await upsertVaultLogin([], {
      origin: "https://example.com",
      username: "owner",
      password: "secret-value"
    }, KEY);
    if (!Array.isArray(saved)) throw new Error("save");
    const opened = await openVaultLogin(saved, "https://example.com", `${KEY}xxxx`);
    expect(opened).toEqual({ error: "vault_corrupt" });
  });

  it("モデルへ返す結果に秘密を入れない", () => {
    expect(vaultLoginReport("https://example.com")).toEqual({
      origin: "https://example.com",
      filled: ["username", "password"]
    });
    expect(redactSecrets("値は secret-value です", ["secret-value"])).toBe("値は •••• です");
  });

  it("短い鍵と無い鍵は保存しない", async () => {
    const input = { origin: "https://example.com", username: "a", password: "b" };
    expect(await upsertVaultLogin([], input, undefined)).toEqual({ error: "vault_key_missing" });
    expect(await upsertVaultLogin([], input, "short-pass")).toEqual({ error: "vault_key_short" });
  });

  it("削除するとそのオリジンの暗号文だけを捨てる", async () => {
    const first = await upsertVaultLogin([], {
      origin: "https://example.com",
      username: "owner",
      password: "secret-value"
    }, KEY);
    if (!Array.isArray(first)) throw new Error("save");
    const both = await upsertVaultLogin(first, {
      origin: "https://member.example.net",
      username: "member",
      password: "other-secret"
    }, KEY);
    if (!Array.isArray(both)) throw new Error("save");
    const left = deleteVaultLogin(both, "https://example.com/login");
    if ("error" in left) throw new Error(left.error);
    expect(left.map((entry) => entry.origin)).toEqual(["https://member.example.net"]);
    expect(JSON.stringify(left)).not.toContain("secret-value");
    expect(deleteVaultLogin(left, "https://example.com")).toEqual({ error: "vault_missing" });
  });

  it("ログインしたオリジンを離れたら閉じる", () => {
    expect(leavesVaultOrigin("https://evil.example/next", "https://example.com")).toBe(true);
    expect(leavesVaultOrigin("https://example.com/home", "https://example.com")).toBe(false);
    expect(leavesVaultOrigin("https://evil.example/", null)).toBe(false);
  });
});
