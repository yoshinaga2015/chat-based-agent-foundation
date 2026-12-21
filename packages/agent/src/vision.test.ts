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
    }, [{ name: "a.png", media: "image/png", dataBase64: "qq==" }], undefined, { AGENT_VISION_MODEL: "@cf/google/gemma-4-26b-a4b-it" });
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

describe("PDF に埋め込まれた文字", () => {
  it("ページの文字を観察に添え、字はそちらを写させる。観察の結果にも元の字を残す", async () => {
    const prompts: string[] = [];
    const out = await describeSpeakAttachments({
      model: "@cf/google/gemma-4-26b-a4b-it",
      ai: ai(async (_model, input) => {
        prompts.push(JSON.stringify(input));
        return { choices: [{ message: { content: "案内状。住所は本多市四季の里。" } }] };
      })
    }, [{
      name: "案内.pdf",
      media: "application/pdf",
      dataBase64: "AAAA",
      pages: [{ media: "image/jpeg", dataBase64: "qq==", text: "住所 本庄市四季の里2丁目57番80" }],
      pageCount: 1
    }]);
    expect(prompts[0]).toContain("本庄市四季の里2丁目57番80");
    expect(prompts[0]).toContain("画像の見た目ではなく下の文字の字を写す");
    expect(out.each[0]).toContain("〔このページに埋め込まれた文字（PDF の文字情報。字は正確）〕\n住所 本庄市四季の里2丁目57番80");
  });

  it("文字のないページ（スキャン）は、これまでどおり画像だけで観察する", async () => {
    const prompts: string[] = [];
    await describeSpeakAttachments({
      model: "@cf/google/gemma-4-26b-a4b-it",
      ai: ai(async (_model, input) => {
        prompts.push(JSON.stringify(input));
        return { choices: [{ message: { content: "案内状。" } }] };
      })
    }, [{ name: "案内.pdf", media: "application/pdf", dataBase64: "AAAA", pages: [{ media: "image/jpeg", dataBase64: "qq==" }], pageCount: 1 }]);
    expect(prompts[0]).not.toContain("埋め込まれた文字");
  });
});

describe("書き起こし用のモデル", () => {
  it("対話で選んだモデルにかかわらず、書き起こし用のモデルで読む", async () => {
    const used: string[] = [];
    await describeSpeakAttachments({
      model: "@cf/zai-org/glm-4.7-flash",
      ai: ai(async (model) => {
        used.push(model);
        return { choices: [{ message: { content: "案内状。" } }] };
      })
    }, [{ name: "a.png", media: "image/png", dataBase64: "qq==" }], undefined, {});
    expect(used).toEqual(["anthropic/claude-sonnet-5.5"]);
  });

  it("AGENT_VISION_MODEL で替えられる", async () => {
    const used: string[] = [];
    await describeSpeakAttachments({
      model: "@cf/google/gemma-4-26b-a4b-it",
      ai: ai(async (model) => {
        used.push(model);
        return { choices: [{ message: { content: "案内状。" } }] };
      })
    }, [{ name: "a.png", media: "image/png", dataBase64: "qq==" }], undefined, { AGENT_VISION_MODEL: "google/gemini-3-flash" });
    expect(used).toEqual(["google/gemini-3-flash"]);
  });

  it("書き起こし用のモデルが失敗したら、無料枠のモデルで読み直す", async () => {
    const used: string[] = [];
    const out = await describeSpeakAttachments({
      model: "openai/gpt-6-luna",
      ai: ai(async (model) => {
        used.push(model);
        if (model === "anthropic/claude-sonnet-5.5") throw new Error("insufficient credits");
        return { choices: [{ message: { content: "案内状。" } }] };
      })
    }, [{ name: "a.png", media: "image/png", dataBase64: "qq==" }], undefined, {});
    expect(used).toEqual(["anthropic/claude-sonnet-5.5", "@cf/google/gemma-4-26b-a4b-it"]);
    expect(out.text).toContain("案内状。");
  });

  it("書き起こしは要約させず、原文の字のまま写させる", async () => {
    let prompt = "";
    await describeSpeakAttachments({
      model: "@cf/google/gemma-4-26b-a4b-it",
      ai: ai(async (_model, input) => {
        prompt = JSON.stringify(input);
        return { choices: [{ message: { content: "案内状。" } }] };
      })
    }, [{ name: "a.png", media: "image/png", dataBase64: "qq==" }], undefined, {});
    expect(prompt).toContain("原文の字のまま一字も変えずに書き起こす");
    expect(prompt).toContain("要約・言い換え・省略をしない");
    expect(prompt).toContain("max_completion_tokens\":4096");
  });
});
