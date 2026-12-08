import { afterEach, describe, expect, it } from "vitest";
import { createDesk, deskAllowSend, installDomainPack, resetDomainPack, type DomainPack, type GmailCredentials } from "agent";
import { sendConfirmedMail } from "./mail-send";

const credentials: GmailCredentials = { clientId: "id", clientSecret: "secret", refreshToken: "refresh" };

/** 宛先は shop@example.com だけを認め、件名と本文は payload のまま返すパック。 */
const pack: DomainPack = {
  id: "mail",
  empty: () => ({}),
  dump: () => ({ dialogue: {}, files: [] }),
  load: () => ({}),
  calcNames: [],
  calcs: () => new Map(),
  mail: {
    templates: ["inquiry"],
    confirm(_state, payload, address) {
      if (address !== "shop@example.com") return { ok: false, reason: "address_not_candidate" };
      const row = payload as { subject?: unknown; body?: unknown };
      if (typeof row.subject !== "string" || typeof row.body !== "string") return { ok: false, reason: "missing_field" };
      return { ok: true, to: address, subject: row.subject, body: row.body, kind: "inquiry", recordTitle: "問い合わせを記録した" };
    }
  }
};

const payload = { subject: "在庫について", body: "青い傘の在庫はありますか。" };

function fetchOk(): typeof fetch {
  return (async (url: string | URL | Request) => {
    const href = String(url);
    if (href.includes("token")) return new Response(JSON.stringify({ access_token: "token" }));
    return new Response(JSON.stringify({ id: "msg-1" }));
  }) as typeof fetch;
}

function fetchCounting(): { fetcher: typeof fetch; calls: () => number } {
  let count = 0;
  return {
    fetcher: (async () => {
      count += 1;
      return new Response("{}");
    }) as typeof fetch,
    calls: () => count
  };
}

afterEach(() => resetDomainPack());

describe("確認してから送るメール", () => {
  it("パックにメールがなければ送らない", async () => {
    const result = await sendConfirmedMail({ desk: deskAllowSend(createDesk(), true), raw: { payload, address: "shop@example.com" }, now: 1, from: "owner@example.com", credentials, fetcher: fetchOk() });
    expect(result).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("対外送信がオフのときは Gmail を呼ばず、記録もしない", async () => {
    installDomainPack(pack);
    const counting = fetchCounting();
    const result = await sendConfirmedMail({ desk: createDesk(), raw: { payload, address: "shop@example.com" }, now: 1, from: "owner@example.com", credentials, fetcher: counting.fetcher });
    expect(result).toMatchObject({ ok: false, reason: "send_blocked" });
    expect(counting.calls()).toBe(0);
  });

  it("パックが認めない宛先は送らない", async () => {
    installDomainPack(pack);
    const counting = fetchCounting();
    const result = await sendConfirmedMail({ desk: deskAllowSend(createDesk(), true), raw: { payload, address: "spoken@example.com" }, now: 1, from: "owner@example.com", credentials, fetcher: counting.fetcher });
    expect(result).toMatchObject({ ok: false, reason: "address_not_candidate" });
    expect(counting.calls()).toBe(0);
  });

  it("Gmail が失敗したら記録しない", async () => {
    installDomainPack(pack);
    const desk = deskAllowSend(createDesk(), true);
    const fetcher = (async () => new Response("no", { status: 500 })) as typeof fetch;
    const result = await sendConfirmedMail({ desk, raw: { payload, address: "shop@example.com" }, now: 1, from: "owner@example.com", credentials, fetcher });
    expect(result).toMatchObject({ ok: false, reason: "gmail_failed", status: 502 });
    expect(desk.sends).toHaveLength(0);
    expect(desk.board.cards.size).toBe(0);
  });

  it("Gmail が通ったあとだけ、パックが確かめた文面で記録を残す", async () => {
    installDomainPack(pack);
    const result = await sendConfirmedMail({ desk: deskAllowSend(createDesk(), true), raw: { payload, address: "shop@example.com" }, now: 1, from: "owner@example.com", credentials, fetcher: fetchOk() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.desk.sends).toEqual([expect.objectContaining({ kind: "inquiry", subject: "在庫について", body: payload.body, address: "shop@example.com" })]);
    expect(result.desk.board.cards.get("mail-1")?.title).toBe("問い合わせを記録した");
    expect(result.desk.posts.at(-1)).toBe("件名: 在庫について　宛先: shop@example.com");
  });

  it("1日の上限を超えたら送らない", async () => {
    installDomainPack(pack);
    const now = Date.parse("2026-12-09T03:00:00Z");
    const prior = Array.from({ length: 5 }, (_, i) => ({ kind: "inquiry", subject: "s", address: "shop@example.com", sentAt: now - i * 1000, body: "b", audit: "a" }));
    const counting = fetchCounting();
    const result = await sendConfirmedMail({ desk: { ...deskAllowSend(createDesk(), true), sends: prior }, raw: { payload, address: "shop@example.com" }, now, from: "owner@example.com", credentials, fetcher: counting.fetcher });
    expect(result).toMatchObject({ ok: false, reason: "daily_cap" });
    expect(counting.calls()).toBe(0);
  });
});
