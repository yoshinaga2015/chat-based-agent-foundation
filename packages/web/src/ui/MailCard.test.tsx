import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MailCard } from "./MailCard";
import type { UiPart } from "../types";

const part: Extract<UiPart, { kind: "mail_card" }> = {
  kind: "mail_card",
  subject: "指値の打診（北の戸建）",
  body: "北の戸建\n希望額: 16000000円",
  candidates: [{ address: "seller@example.com" }],
  fields: {
    kind: "price-inquiry",
    propertyId: "p1",
    propertyName: "北の戸建",
    location: "札幌市北区",
    offerYen: null,
    purpose: "",
    senderName: "山田",
    senderContact: "buyer@example.com",
    note: "",
    askedYen: 16_000_000,
    grounds: "路線価",
    address: "seller@example.com"
  }
};

describe("仲介メールのカード", () => {
  it("全文と宛先を出し、対外送信がオフならボタンを止める", () => {
    const html = renderToStaticMarkup(createElement(MailCard, { part, sendEnabled: false }));
    expect(html).toContain("指値の打診（北の戸建）");
    expect(html).toContain("希望額: 16000000円");
    expect(html).toContain("seller@example.com");
    expect(html).toContain("対外送信がオフです");
    expect(html).toContain("disabled");
  });
});
