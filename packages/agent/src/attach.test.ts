import { describe, expect, it } from "vitest";
import { SPEAK_ATTACH_MAX_BYTES, SPEAK_ATTACH_MAX_COUNT, SPEAK_ATTACH_MAX_TOTAL_BYTES, parseSpeakAttachments, userContentWithAttachments } from "./attach";

describe("チャット添付", () => {
  it("空は通す", () => {
    expect(parseSpeakAttachments(undefined)).toEqual({ ok: true, attachments: [] });
  });

  it("画像1枚を受理する", () => {
    const dataBase64 = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xd9));
    const parsed = parseSpeakAttachments([{ name: "a.jpg", media: "image/jpeg", dataBase64 }]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.attachments[0]?.name).toBe("a.jpg");
  });

  it("上限までの枚数は受け、超えたら拒む", () => {
    const dataBase64 = "AAAA";
    const files = (count: number) => Array.from({ length: count }, (_, index) => ({ name: `${index}.png`, media: "image/png", dataBase64 }));
    const ok = parseSpeakAttachments(files(SPEAK_ATTACH_MAX_COUNT));
    expect(ok.ok && ok.attachments).toHaveLength(SPEAK_ATTACH_MAX_COUNT);
    expect(parseSpeakAttachments(files(SPEAK_ATTACH_MAX_COUNT + 1))).toEqual({ ok: false, reason: "too_many" });
  });

  it("1件ずつは上限内でも、合計が上限を超えたら拒む", () => {
    const big = "A".repeat(Math.floor((SPEAK_ATTACH_MAX_BYTES * 4) / 3 / 4) * 4);
    const files = Array.from({ length: Math.ceil(SPEAK_ATTACH_MAX_TOTAL_BYTES / SPEAK_ATTACH_MAX_BYTES) + 1 }, (_, index) => ({ name: `${index}.png`, media: "image/png", dataBase64: big }));
    expect(parseSpeakAttachments(files)).toEqual({ ok: false, reason: "too_large" });
  });

  it("どの記録の資料として添えたか（target）を受け取る", () => {
    expect(parseSpeakAttachments([{ name: "a.png", media: "image/png", dataBase64: "AAAA", target: " p2 " }])).toEqual({
      ok: true,
      attachments: [{ name: "a.png", media: "image/png", dataBase64: "AAAA", target: "p2" }]
    });
  });

  it("PDF はページ画像と総ページ数を添えて受理する", () => {
    const parsed = parseSpeakAttachments([{
      name: "a.pdf",
      media: "application/pdf",
      dataBase64: "AAAA",
      pages: [{ media: "image/jpeg", dataBase64: "qq==" }],
      pageCount: 8
    }]);
    expect(parsed).toEqual({
      ok: true,
      attachments: [{ name: "a.pdf", media: "application/pdf", dataBase64: "AAAA", pages: [{ media: "image/jpeg", dataBase64: "qq==" }], pageCount: 8 }]
    });
  });

  it("ページ画像のない PDF、上限を超えるページ、総数より多いページ、画像に付いたページは拒む", () => {
    const page = { media: "image/jpeg", dataBase64: "qq==" };
    const pdf = { name: "a.pdf", media: "application/pdf", dataBase64: "AAAA" };
    expect(parseSpeakAttachments([{ ...pdf, pages: [{ ...page, text: 42 }], pageCount: 1 }])).toEqual({ ok: false, reason: "bad_pages" });
    const withText = parseSpeakAttachments([{ ...pdf, pages: [{ ...page, text: "  住所 本庄市  " }], pageCount: 1 }]);
    expect(withText.ok && withText.attachments[0]?.pages?.[0]?.text).toBe("住所 本庄市");
    expect(parseSpeakAttachments([pdf])).toEqual({ ok: false, reason: "bad_pages" });
    expect(parseSpeakAttachments([{ ...pdf, pages: Array(5).fill(page), pageCount: 9 }])).toEqual({ ok: false, reason: "bad_pages" });
    expect(parseSpeakAttachments([{ ...pdf, pages: [page, page], pageCount: 1 }])).toEqual({ ok: false, reason: "bad_pages" });
    expect(parseSpeakAttachments([{ ...pdf, pages: [{ media: "image/png", dataBase64: "qq==" }], pageCount: 1 }])).toEqual({ ok: false, reason: "bad_pages" });
    expect(parseSpeakAttachments([{ name: "a.png", media: "image/png", dataBase64: "qq==", pages: [page], pageCount: 1 }])).toEqual({ ok: false, reason: "bad_pages" });
  });

  it("画像は Chat Completions に載せない（観察文は呼び出し側）", () => {
    expect(userContentWithAttachments("見て", [
      { name: "x.png", media: "image/png", dataBase64: "qq==" }
    ])).toBe("見て");
  });

  it("PDF は注記だけ", () => {
    const content = userContentWithAttachments("", [
      { name: "deed.pdf", media: "application/pdf", dataBase64: "AAAA" }
    ]);
    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) return;
    expect(content.some((part) => part.type === "text" && part.text.includes("deed.pdf"))).toBe(true);
    expect(content.some((part) => part.type === "image_url")).toBe(false);
  });

  it("新しい記録を作る印だけを持ち越し、真偽値でなければ付けない", () => {
    const dataBase64 = btoa("img");
    const marked = parseSpeakAttachments([{ name: "a.jpg", media: "image/jpeg", dataBase64, newRecord: true }]);
    expect(marked.ok && marked.attachments[0]?.newRecord).toBe(true);
    const loose = parseSpeakAttachments([{ name: "b.jpg", media: "image/jpeg", dataBase64, newRecord: "yes" }]);
    expect(loose.ok && "newRecord" in (loose.attachments[0] ?? {})).toBe(false);
  });
});
