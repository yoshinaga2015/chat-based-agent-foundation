import { describe, expect, it } from "vitest";
import { describeSpeakAttachments } from "./vision";
import type { AiBinding } from "./config";

function ai(run: AiBinding["run"]): AiBinding {
  return { run, websearch: async () => new Response("{}") };
}

describe("画像観察", () => {
  it("画像を image_url で渡し、本文と usage を取り出す", async () => {
    let sent: unknown;
    const out = await describeSpeakAttachments({
      model: "openai/gpt-6-luna",
      ai: ai(async (_model, input) => {
        sent = input;
        return { choices: [{ message: { content: "白い壁に価格表がある。" } }], usage: { prompt_tokens: 100, completion_tokens: 20 } };
      })
    }, [{ name: "a.png", media: "image/png", dataBase64: "qq==" }]);
    expect(out.text).toBe("【添付画像 a.png の観察】\n白い壁に価格表がある。");
    expect(out.each).toEqual(["【添付画像 a.png の観察】\n白い壁に価格表がある。"]);
    expect(out.tokens).toBe(120);
    expect(JSON.stringify(sent)).toContain("data:image/png;base64,qq==");
    expect(JSON.stringify(sent)).not.toContain("enable_thinking");
  });

  it("Workers AI のモデルは思考を止め、出力に上限を付けて観察する", async () => {
    let sent: Record<string, unknown> = {};
    await describeSpeakAttachments({
      model: "@cf/google/gemma-4-26b-a4b-it",
      ai: ai(async (_model, input) => {
        sent = input;
        return { choices: [{ message: { content: "見積書。" } }] };
      })
    }, [{ name: "a.png", media: "image/png", dataBase64: "qq==" }]);
    expect(sent).toMatchObject({ max_completion_tokens: 2048, chat_template_kwargs: { enable_thinking: false } });
  });

  it("PDF はページごとに観察し、読んだ範囲を見出しに書く。原本のバイトは渡さない", async () => {
    const sent: string[] = [];
    const out = await describeSpeakAttachments({
      model: "m",
      ai: ai(async (_model, input) => {
        const body = JSON.stringify(input);
        sent.push(body);
        return {
          choices: [{ message: { content: body.includes("p1==") ? "製品仕様書。価格 2,000万円。" : "配線図。" } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 }
        };
      })
    }, [{
      name: "仕様書.pdf",
      media: "application/pdf",
      dataBase64: "AAAA",
      pages: [{ media: "image/jpeg", dataBase64: "p1==" }, { media: "image/jpeg", dataBase64: "p2==" }],
      pageCount: 8
    }]);
    expect(out.text).toBe("【添付PDF 仕様書.pdf の観察（全 8 ページのうち先頭 2 ページ）】\n〔1 ページ目〕\n製品仕様書。価格 2,000万円。\n\n〔2 ページ目〕\n配線図。");
    expect(out.tokens).toBe(30);
    expect(sent).toHaveLength(2);
    expect(sent.some((body) => body.includes("AAAA"))).toBe(false);
  });

  it("一部のページが失敗したら、そのページ番号を見出しに書く。全ページ失敗なら投げる", async () => {
    const pages = [{ media: "image/jpeg" as const, dataBase64: "p1==" }, { media: "image/jpeg" as const, dataBase64: "p2==" }];
    const pdf = { name: "a.pdf", media: "application/pdf" as const, dataBase64: "AAAA", pages, pageCount: 2 };
    const partial = await describeSpeakAttachments({
      model: "m",
      ai: ai(async (_model, input) => {
        if (JSON.stringify(input).includes("p2==")) throw new Error("3046: Request timeout");
        return { choices: [{ message: { content: "見積書。" } }] };
      })
    }, [pdf]);
    expect(partial.text).toBe("【添付PDF a.pdf の観察（全 2 ページ。2 ページ目は観察に失敗した）】\n〔1 ページ目〕\n見積書。");
    await expect(describeSpeakAttachments({
      model: "m",
      ai: ai(async () => { throw new Error("3046: Request timeout"); })
    }, [pdf])).rejects.toThrow("3046");
  });

  it("画像もページ画像も無ければ呼ばない", async () => {
    await expect(describeSpeakAttachments({
      model: "m",
      ai: ai(async () => {
        throw new Error("called");
      })
    }, [{ name: "a.pdf", media: "application/pdf", dataBase64: "AAAA" }])).resolves.toEqual({ text: null, tokens: 0, each: [null] });
  });
});
