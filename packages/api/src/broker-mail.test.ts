import { describe, expect, it } from "vitest";
import { createDesk, deskAllowSend, type GmailCredentials, type MailDocument } from "agent";
import { deliverBrokerMail } from "./broker-mail";

const documents: MailDocument[] = [
  { id: "flyer-1", propertyId: "p1", text: "担当 seller@example.com" }
];

const credentials: GmailCredentials = {
  clientId: "id",
  clientSecret: "secret",
  refreshToken: "refresh"
};

const fields = {
  kind: "price-inquiry",
  propertyId: "p1",
  propertyName: "北の戸建",
  location: "札幌市北区",
  askedYen: 16_000_000,
  grounds: "路線価と賃料から",
  senderName: "山田",
  senderContact: "buyer@example.com",
  subject: "北の戸建の価格について",
  body: "お世話になっております。山田です。\n路線価と賃料を踏まえ、16000000円でご相談できますでしょうか。\nご返信をお待ちしております。"
};

function fetchOk(): typeof fetch {
  return (async (url: string | URL | Request) => {
    const href = String(url);
    if (href.includes("token")) return new Response(JSON.stringify({ access_token: "token" }));
    return new Response(JSON.stringify({ id: "msg-1" }));
  }) as typeof fetch;
}

describe("仲介メールの送信", () => {
  it("対外送信がオフのときは Gmail を呼ばず、記録もしない", async () => {
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch;
    const result = await deliverBrokerMail({
      desk: createDesk(),
      documents,
      raw: fields,
      now: 1,
      from: "owner@example.com",
      credentials,
      fetcher
    });
    expect(result).toMatchObject({ ok: false, reason: "send_blocked" });
    expect(called).toBe(false);
  });

  it("資料にない宛先は送らない", async () => {
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch;
    const result = await deliverBrokerMail({
      desk: deskAllowSend(createDesk(), true),
      documents,
      raw: { ...fields, address: "spoken@example.com" },
      now: 1,
      from: "owner@example.com",
      credentials,
      fetcher
    });
    expect(result).toMatchObject({ ok: false, reason: "address_not_candidate" });
    expect(called).toBe(false);
  });

  it("Gmail が失敗したら記録しない", async () => {
    const fetcher = (async () => new Response("no", { status: 500 })) as typeof fetch;
    const desk = deskAllowSend(createDesk(), true);
    const result = await deliverBrokerMail({
      desk,
      documents,
      raw: fields,
      now: 1,
      from: "owner@example.com",
      credentials,
      fetcher
    });
    expect(result).toMatchObject({ ok: false, reason: "gmail_failed", status: 502 });
    expect(desk.sends).toHaveLength(0);
    expect(desk.board.cards.size).toBe(0);
  });

  it("Gmail が通ったあとだけ、指値の記録を残す", async () => {
    const result = await deliverBrokerMail({
      desk: deskAllowSend(createDesk(), true),
      documents,
      raw: { ...fields, offerYen: 18_000_000 },
      now: 1,
      from: "owner@example.com",
      credentials,
      fetcher: fetchOk()
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.desk.sends).toHaveLength(1);
    expect(result.desk.sends[0]?.subject).toBe("北の戸建の価格について");
    expect(result.desk.sends[0]?.body).toBe(fields.body);
    expect(result.desk.sends[0]?.body).not.toContain("提示価格");
    expect(result.desk.sends[0]?.body).not.toContain("希望額:");
    expect(result.desk.board.cards.get("mail-1")?.title).toBe("指値の打診を記録した");
    expect(result.desk.posts[0]).not.toContain("16000000");
  });
});
