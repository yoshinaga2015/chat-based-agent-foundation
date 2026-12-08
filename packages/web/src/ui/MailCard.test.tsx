import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MailCard, mailReason } from "./MailCard";
import type { UiPart } from "../types";

const part: Extract<UiPart, { kind: "mail_card" }> = {
  kind: "mail_card",
  subject: "在庫について",
  body: "青い傘の在庫はありますか。\n数量: 3",
  candidates: [{ address: "shop@example.com" }],
  payload: { kind: "inquiry", subject: "在庫について", body: "青い傘の在庫はありますか。\n数量: 3" }
};

describe("確認カード", () => {
  it("全文と宛先を出し、対外送信がオフならボタンを止める", () => {
    const html = renderToStaticMarkup(createElement(MailCard, { part, sendEnabled: false }));
    expect(html).toContain("在庫について");
    expect(html).toContain("数量: 3");
    expect(html).toContain("shop@example.com");
    expect(html).toContain("対外送信がオフです");
    expect(html).toContain("disabled");
  });

  it("送れなかった理由を、殻の理由の文言で出す", () => {
    expect(mailReason("daily_cap")).toBe("今日の送信は上限（5通）に達しました");
    expect(mailReason("address_not_candidate", "資料にない宛先")).toBe("資料にない宛先");
  });
});
