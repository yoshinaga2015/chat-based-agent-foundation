import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { extractCodeSpans, extractMarkdownSpans, fixText, lintText } from "./lint-ja.mjs";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");

describe("Markdown 抽出と検査", () => {
  it("コードブロックとインラインコードはスキップし、本文の違反だけを検知する", () => {
    const md = [
      "# 見出し",
      "",
      "本文では技能書と画面の部品を使う。データが無い。",
      "",
      "インラインコード `技能書` や `が無い` は対象外。",
      "",
      "```ts",
      'const label = "技能書と画面の部品が無いと言えるでしょう";',
      "```",
      "",
      "末尾の結論と言えるでしょう。"
    ].join("\n");

    const spans = extractMarkdownSpans(md);
    assert.ok(spans.every((s) => !md.slice(s.start, s.end).includes("const label")));

    const findings = lintText(md, "docs/sample.md");
    assert.deepEqual(
      findings.map((f) => [f.line, f.ruleId, f.match]),
      [
        [3, "jargon/skill-book", "技能書"],
        [3, "jargon/ui-part", "画面の部品"],
        [3, "copy/ga-nai-kanji", "が無い"],
        [11, "ai-cliche/forced-conclusion", "と言えるでしょう"]
      ]
    );
  });

  it("HTML コメントの抑止ディレクティブが効く", () => {
    const md = [
      "<!-- ja-lint-disable-next-line jargon/skill-book -->",
      "技能書と計算核",
      "<!-- ja-lint-disable -->",
      "縦切りと滝グラフ",
      "<!-- ja-lint-enable -->",
      "接続票"
    ].join("\n");

    const findings = lintText(md, "docs/suppress.md");
    assert.deepEqual(
      findings.map((f) => [f.line, f.ruleId]),
      [
        [2, "jargon/calc-core"],
        [6, "jargon/connect-ticket"]
      ]
    );
  });
});

describe("TypeScript / TSX の抽出と検査", () => {
  it("文字列・テンプレート・JSX テキスト・JSX 属性を検査し、コメント・正規表現・ジェネリクスで誤爆しない", () => {
    const tsx = [
      "// コメント内の技能書は既定でスキップ",
      "const re = /画面の部品|が無い/g;",
      "const map = new Map<string, number>();",
      'const msg = "ダウンロードの部品から活用してください";',
      "const tmpl = `結果が${map.size > 0 ? 'ある' : '無い'}ことと、計算核の説明`;",
      "export function Card() {",
      '  return <section aria-label="画面上の部品"><p>データが無い場合はこちら。お役に立てれば幸いです</p></section>;',
      "}"
    ].join("\n");

    const spans = extractCodeSpans(tsx, { jsx: true });
    assert.ok(spans.some((s) => tsx.slice(s.start, s.end).includes("データが無い")));

    const findings = lintText(tsx, "packages/web/src/Card.tsx");
    assert.deepEqual(
      findings.map((f) => [f.line, f.ruleId, f.match]),
      [
        [4, "jargon/download-part", "ダウンロードの部品"],
        [4, "copy/empty-closing-katsuyou", "活用してください"],
        [5, "jargon/calc-core", "計算核"],
        [7, "jargon/ui-part", "画面上の部品"],
        [7, "copy/ga-nai-kanji", "が無い"],
        [7, "copy/empty-closing-chatbot", "お役に立てれば幸いです"]
      ]
    );
  });

  it("型引数の付いた部品の中と後ろも読む", () => {
    const tsx = ["export function Board() {", '  return <div><Flow<Item> nodes={nodes} label="値が無い"><p>計算核</p></Flow></div>;', "}", 'const after = "技能書";'].join("\n");
    assert.deepEqual(lintText(tsx, "packages/web/src/Board.tsx").map((f) => f.match), ["が無い", "計算核", "技能書"]);
    // 読めないタグがあっても、止まらずに先へ進む。
    assert.ok(extractCodeSpans("const x = <p>1 <2 と</p>;", { jsx: true }).length > 0);
  });

  it("行コメントによる抑止が効く", () => {
    const ts = [
      "// ja-lint-disable-next-line copy/ga-nai-kanji",
      'const a = "値が無い";',
      'const b = "技能書"; // ja-lint-disable-line jargon',
      'const c = "計算核";'
    ].join("\n");

    const findings = lintText(ts, "packages/agent/src/sample.ts");
    assert.deepEqual(
      findings.map((f) => [f.line, f.ruleId]),
      [[4, "jargon/calc-core"]]
    );
  });
});

describe("自動修正（fixText）", () => {
  it("安全に自動修正できる箇所だけを正確に書き換え、2回目の適用は 0 件（冪等）", () => {
    const src = [
      'const a = "技能書に情報が無い場合はダウンロードの部品から確認して下さい。";',
      'const b = "これは非常に重要であり、活用してください。";'
    ].join("\n");

    const first = fixText(src, "packages/web/src/sample.ts");
    assert.equal(first.fixedCount, 4);
    assert.equal(
      first.text,
      [
        'const a = "スキルに情報がない場合はダウンロードカードから確認してください。";',
        'const b = "これは非常に重要であり、活用してください。";'
      ].join("\n")
    );
    // 自動修正対象外は remaining に残る
    assert.deepEqual(
      first.remaining.map((f) => f.ruleId),
      ["ai-cliche/empty-emphasis", "copy/empty-closing-katsuyou"]
    );

    const second = fixText(first.text, "packages/web/src/sample.ts");
    assert.equal(second.fixedCount, 0);
    assert.equal(second.text, first.text);
  });
});

describe("翻訳調と AI 常套句の検知", () => {
  it("直訳調とダッシュ挿入を検知する", () => {
    const md = "ツールを使うことによって、効率を上げることができます。これは——つまり本質——であり、なぜなら、速いからだ。";
    const findings = lintText(md, "docs/style.md");
    assert.deepEqual(
      findings.map((f) => f.ruleId),
      [
        "translationese/suru-koto-ni-yotte",
        "translationese/suru-koto-ga-dekiru",
        "translationese/em-dash-insertion",
        "translationese/cleft-nazenara"
      ]
    );
  });
});

describe("hook ゲート", () => {
  it("コミット以外のコマンドは即座に allow を返す", () => {
    const gate = resolve(ROOT, ".cursor/hooks/ja-lint-gate.mjs");
    if (!existsSync(gate)) return;
    const out = execFileSync("node", [gate], {
      input: JSON.stringify({ command: "pnpm test" }),
      encoding: "utf8"
    });
    assert.deepEqual(JSON.parse(out), { permission: "allow" });
  });
});
