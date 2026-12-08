import { describe, expect, it } from "vitest";
import { emptyBoard } from "./kanban";
import { MAIL_DAILY_CAP, mailCapReached, recordSentMail } from "./mail";

const mail = { to: "shop@example.com", subject: "在庫について", body: "青い傘の在庫はありますか。", kind: "inquiry", recordTitle: "問い合わせを記録した" };

describe("確認してから送るメールの記録", () => {
  it("送った記録とカンバンの完了カードを残し、監査には本文を出さない", () => {
    const now = Date.parse("2026-12-09T00:00:00Z");
    const recorded = recordSentMail(emptyBoard(), mail, now);
    expect(recorded.ok).toBe(true);
    if (!recorded.ok) return;
    expect(recorded.record).toMatchObject({ kind: "inquiry", subject: "在庫について", address: "shop@example.com", sentAt: now, body: mail.body });
    expect(recorded.record.audit).toBe("件名: 在庫について　宛先: shop@example.com");
    const card = recorded.board.cards.get(`mail-${now}`);
    expect(card).toMatchObject({ title: "問い合わせを記録した", state: "完了" });
    expect(card?.body).not.toContain("青い傘");
  });

  it("同じ日本時間の日に上限まで送ったら、次は止める", () => {
    const now = Date.parse("2026-10-15T10:00:00Z");
    const prior = Array.from({ length: MAIL_DAILY_CAP }, (_, index) => ({ sentAt: now + index }));
    expect(mailCapReached(prior, now)).toBe(true);
    expect(mailCapReached(prior.slice(1), now)).toBe(false);
    // 日本時間の前日に送った分は数えない。
    expect(mailCapReached(prior.map((row) => ({ sentAt: row.sentAt - 24 * 60 * 60 * 1000 })), now)).toBe(false);
  });
});
