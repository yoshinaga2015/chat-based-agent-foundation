import { describe, expect, it } from "vitest";
import { endsWithPromise, pickFinalReply, synthesizeAfterTools } from "./finalizeReply";

describe("finalizeReply", () => {
  it("本文があればそのまま", () => {
    expect(pickFinalReply("  置きました。 ", [{ ok: true }])).toBe("置きました。");
  });

  it("ツール無しの空は空のまま", () => {
    expect(pickFinalReply("", [])).toBe("");
  });

  it("失敗のみなら続き不可の文", () => {
    expect(synthesizeAfterTools([{ ok: false, reason: "act_error" }])).toMatch(/続きませんでした/);
  });

  it("成功と失敗が混ざれば一部まで進んだ文", () => {
    expect(synthesizeAfterTools([{ ok: true }, { ok: false }])).toMatch(/一部まで/);
  });

  it("成功のみなら一通り終わった文", () => {
    expect(synthesizeAfterTools([{ ok: true }, { ok: true }])).toMatch(/一通り/);
  });
});

describe("予告で終わる返答", () => {
  it("まだ行っていない作業の予告を拾う", () => {
    for (const text of [
      "先ほど挙げた商品のリンクを、改めて各サイトから取得して整理いたします。少々お待ちください。\n\n（※現在、各サイトの検索結果から該当する商品のURLを特定する作業を行っております）",
      "これ以外に、狭山市、上尾市、白岡市、秩父市についても、同様に「1,200万円以下の戸建て」を重点的に詳しく調べて、リストアップしてまいります。\n\n少々お待ちください。",
      "では、2つ目の店の一覧を調べます。",
      "残りの店も引き続き探します。",
      "これからアットホームで確認いたします。"
    ]) {
      expect(endsWithPromise(text), text).toBe(true);
    }
  });

  it("結果の報告、問いかけ、利用者への依頼は予告にしない", () => {
    for (const text of [
      "置きました。",
      "候補を3件出しました。リンクは各カードにあります。",
      "より多くの商品を探してもよろしいでしょうか？",
      "予算と色を教えてください。",
      "1つ目の店では見つかりませんでした。条件を広げると候補が出る可能性があります。",
      "こんばんは。何かお手伝いできることはありますか？",
      ""
    ]) {
      expect(endsWithPromise(text), text).toBe(false);
    }
  });
});
