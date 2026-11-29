import { describe, expect, it } from "vitest";
import { GmailError, gmailCredentials, gmailSend, rfc5322 } from "./gmail";

const credentials = { clientId: "cid", clientSecret: "csecret", refreshToken: "rtoken" };
const message = { from: "owner@example.com", to: "owner@example.com", subject: "【fudo】定点観測：終わりました", text: "相場は月9.2万円でした。" };

function decodeRaw(raw: string): string {
  const binary = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

function decodeB64Utf8(value: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(value), (char) => char.charCodeAt(0)));
}

describe("gmailSend", () => {
  it("更新トークンでアクセストークンを取り、UTF-8 の件名と本文で送る", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.includes("oauth2")) return Response.json({ access_token: "atoken", expires_in: 3599 });
      return Response.json({ id: "m1" });
    }) as unknown as typeof fetch;
    await expect(gmailSend(credentials, message, fetcher)).resolves.toEqual({ id: "m1" });
    const form = new URLSearchParams(String(calls[0]!.init.body));
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe("rtoken");
    expect((calls[1]!.init.headers as Record<string, string>).authorization).toBe("Bearer atoken");
    const raw = decodeRaw(JSON.parse(String(calls[1]!.init.body)).raw);
    const subject = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(raw)?.[1] ?? "";
    expect(decodeB64Utf8(subject)).toBe(message.subject);
    const body = raw.split("\r\n\r\n")[1]!.replace(/\r\n/g, "");
    expect(decodeB64Utf8(body)).toBe(message.text);
    expect(raw).toContain("To: owner@example.com");
  });

  it("更新トークンが無効なら token の段で止め、送らない", async () => {
    let sends = 0;
    const fetcher = (async (url: string) => {
      if (url.includes("oauth2")) return Response.json({ error: "invalid_grant" }, { status: 400 });
      sends += 1;
      return Response.json({ id: "m1" });
    }) as unknown as typeof fetch;
    const error = await gmailSend(credentials, message, fetcher).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GmailError);
    expect(error).toMatchObject({ step: "token", status: 400, code: "invalid_grant" });
    expect(sends).toBe(0);
  });

  it("送信の失敗は Gmail の状態を持って投げる", async () => {
    const fetcher = (async (url: string) => {
      if (url.includes("oauth2")) return Response.json({ access_token: "atoken" });
      return Response.json({ error: { status: "PERMISSION_DENIED" } }, { status: 403 });
    }) as unknown as typeof fetch;
    await expect(gmailSend(credentials, message, fetcher)).rejects.toMatchObject({ step: "send", status: 403, code: "PERMISSION_DENIED" });
  });

  it("ヘッダに改行を混ぜられない", () => {
    expect(() => rfc5322({ ...message, subject: "a\r\nBcc: x@example.com" })).toThrow();
  });

  it("資格情報は 3 つそろったときだけ返す", () => {
    expect(gmailCredentials({ FUDO_GMAIL_CLIENT_ID: "a", FUDO_GMAIL_CLIENT_SECRET: "b" })).toBeNull();
    expect(gmailCredentials({ FUDO_GMAIL_CLIENT_ID: "a", FUDO_GMAIL_CLIENT_SECRET: "b", FUDO_GMAIL_REFRESH_TOKEN: "c" })).toEqual({ clientId: "a", clientSecret: "b", refreshToken: "c" });
  });
});
