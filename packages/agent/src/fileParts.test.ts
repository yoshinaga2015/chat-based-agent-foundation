import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { assetSize } from "./assets";
import { readsOutside } from "./botProposals";
import { botToolNames } from "./bots";
import { chunkLines, documentReading } from "./fileParts";
import { FILE_PART_CHARS, fileKind, fileOutlineInput, filePartsInput, installFiles, mediaOf, readFileTool } from "./files";
import { readOfficeText, readWorkbook } from "./previewWorkbook";
import { isUnattendedTool } from "./unattendedTools";

const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));

const book = (rows: string, styles = "", workbookPr = "") => zip({
  "xl/workbook.xml": `<workbook>${workbookPr}<sheets><sheet name="売上" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
  ...(styles ? { "xl/styles.xml": styles } : {})
});

describe("ファイルの種類", () => {
  it("ブラウザが種類を付けないファイルは、名前から決める", () => {
    expect(mediaOf("覚え書き.md", "")).toBe("text/markdown");
    expect(mediaOf("a.pdf", "application/octet-stream")).toBe("application/pdf");
    expect([["a.pptx", ""], ["a.xlsm", ""], ["a.doc", ""], ["録画", "video/mp4"], ["a.m4a", ""], ["a.zip", "application/zip"]].map(([name, type]) => fileKind(name!, type!))).toEqual(["slides", "sheet", "word", "video", "audio", "other"]);
  });
});

describe("Excel", () => {
  it("書式だけのセルの隣の値を、そのセルの値として読まない", () => {
    const sheets = readWorkbook(book(`<row r="1"><c r="A1" s="1"/><c r="B1"><v>5</v></c></row>`));
    expect(sheets?.[0]?.rows[0]?.map((cell) => cell.text)).toEqual(["", "5"]);
  });

  it("日付の書式のセルは日付にし、ほかの数はそのまま", () => {
    const styles = `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy&quot;年&quot;m&quot;月&quot;"/><numFmt numFmtId="165" formatCode="0&quot;年&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="22"/></cellXfs></styleSheet>`;
    const cell = (at: string, style: number, value: number) => `<c r="${at}1" s="${style}"><v>${value}</v></c>`;
    const sheets = readWorkbook(book(`<row r="1">${cell("A", 0, 46023)}${cell("B", 1, 46023)}${cell("C", 2, 46023)}${cell("D", 3, 35)}${cell("E", 4, 46023.5)}</row>`, styles));
    expect(sheets?.[0]?.rows[0]?.map((value) => value.text)).toEqual(["46023", "2026-01-01", "2026-01-01", "35", "2026-01-01 12:00"]);
  });

  it("行の番号を付けて、区切りに分ける", () => {
    const rows = Array.from({ length: 900 }, (_, index) => (index === 1 ? "" : `<row r="${index + 1}"><c r="A${index + 1}"><v>${1000 + index}</v></c><c r="B${index + 1}" t="inlineStr"><is><t>品目${index}</t></is></c></row>`)).join("");
    const reading = documentReading("売上.xlsx", "", book(rows))!;
    expect(reading.parts.length).toBeGreaterThan(1);
    expect(reading.parts[0]!.label).toMatch(/^シート「売上」1〜\d+行$/);
    expect(reading.parts[0]!.text!.split("\n").slice(0, 2)).toEqual(["1: 1000 | 品目0", "3: 1002 | 品目2"]);
    expect(reading.parts.every((part) => [...part.text!].length <= FILE_PART_CHARS)).toBe(true);
  });
});

describe("シートの多い Excel", () => {
  it("シートの始まりを添え、長いシートがあっても、ほかのシートを落とさない", () => {
    const row = (number: number) => `<row r="${number}"><c r="A${number}" t="inlineStr"><is><t>${"あ".repeat(4_000)}</t></is></c></row>`;
    const sheet = (count: number) => `<worksheet><sheetData>${Array.from({ length: count }, (_, index) => row(index + 1)).join("")}</sheetData></worksheet>`;
    const reading = documentReading("a.xlsx", "", zip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="明細" r:id="rId1"/><sheet name="まとめ" r:id="rId2"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": sheet(700),
      "xl/worksheets/sheet2.xml": sheet(2)
    }))!;
    expect(reading.sections).toEqual([{ name: "明細", from: 1 }, { name: "まとめ", from: 301 }]);
    expect(reading.parts.at(-1)!.label).toBe("シート「まとめ」2〜2行");
    expect(reading.note).toContain("後ろのほうを読んでいない");
  });
});

describe("Word と PowerPoint", () => {
  const slide = (text: string) => `<p:sld><a:p><a:r><a:t>${text}</a:t></a:r><a:r><a:t>高</a:t></a:r></a:p></p:sld>`;
  it("スライドは見せる順に並べ、1つの段落の中の文字をつなげる", () => {
    const bytes = zip({
      "ppt/presentation.xml": `<p:presentation><p:sldIdLst><p:sldId id="1" r:id="rId2"/><p:sldId id="2" r:id="rId1"/></p:sldIdLst></p:presentation>`,
      "ppt/_rels/presentation.xml.rels": `<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>`,
      "ppt/slides/slide1.xml": slide("売上"),
      "ppt/slides/slide2.xml": slide("標")
    });
    expect(documentReading("a.pptx", "", bytes)!.parts).toEqual([{ label: "スライド1", text: "標高" }, { label: "スライド2", text: "売上高" }]);
    expect(readOfficeText(bytes)).toBe("1\n標高\n2\n売上高");
  });

  it("貼られた画像があれば、読んでいないと添える", () => {
    const word = (body: string) => documentReading("a.docx", "", zip({ "word/document.xml": `<w:document><w:p w:id="1"><w:pPr/><w:r><w:t>本文</w:t></w:r></w:p>${body}</w:document>` }));
    expect(word("")).toEqual({ parts: [{ label: "全文", text: "本文" }] });
    expect(word(`<w:p><a:blip r:embed="rId1"/></w:p>`)!.note).toBe("文書に貼られた画像は読んでいない");
  });

  it("古い形式と壊れたファイルは、理由を返す", () => {
    expect(documentReading("a.doc", "application/msword", new Uint8Array([1]))).toMatchObject({ parts: [], note: expect.stringContaining(".docx") });
    expect(documentReading("a.docx", "", new Uint8Array([1]))).toMatchObject({ parts: [], note: expect.stringContaining("開けなかった") });
  });
});

describe("テキスト", () => {
  it("Shift_JIS の CSV も読む", () => {
    const bytes = new Uint8Array([0x93, 0xfa, 0x95, 0x74, 0x2c, 0x8b, 0xe0, 0x8a, 0x7a]);
    expect(documentReading("a.csv", "text/csv", bytes)!.parts).toEqual([{ label: "全文", text: "日付,金額" }]);
  });

  it("文字でなければ、読めないと返す", () => {
    expect(documentReading("a.txt", "", new Uint8Array([0, 1, 2]))!.note).toBe("文字として読めなかった");
  });

  it("長い1行は途中で切り、行は分けない", () => {
    expect(chunkLines(["ab", "cd", "efghijk"], 6)).toEqual([{ from: 0, to: 1, text: "ab\ncd" }, { from: 2, to: 2, text: "efghij" }, { from: 2, to: 2, text: "k" }]);
  });
});

describe("置くものの確かめ", () => {
  it("決めた形の読み取りだけを通す", () => {
    expect(filePartsInput([{ label: "1ページ", text: "文", image: "i1", extra: 1 }])).toEqual([{ label: "1ページ", text: "文", image: "i1" }]);
    expect(fileOutlineInput({ total: 3, note: "注", sections: [{ name: "売上", from: 1 }, { name: 1 }] })).toEqual({ total: 3, note: "注", sections: [{ name: "売上", from: 1 }] });
    expect([fileOutlineInput({ total: -1 }), fileOutlineInput({ total: 9999 }), fileOutlineInput(null)]).toEqual([null, null, null]);
    for (const part of [{ label: "a", image: "../x" }, { label: "a", audio: "i1" }, { text: "a" }, { label: "a", text: "あ".repeat(FILE_PART_CHARS + 1) }]) expect(filePartsInput([part])).toBeNull();
  });

  it("絵の比に合わせた大きさで置く", () => {
    const size = (title: string, w: number, h: number) => assetSize({ title, media: "", file: { version: 1, ready: true, thumb: { w, h } } });
    expect(size("a.png", 960, 480)).toEqual({ w: 320, h: 160 });
    expect(size("a.pdf", 700, 990)).toEqual({ w: 220, h: 343 });
    expect(assetSize({ title: "a.xlsx", media: "" })).toBeUndefined();
  });
});

describe("read_file", () => {
  it("引数を整えて渡し、失敗は断りにする", async () => {
    const seen: unknown[] = [];
    installFiles(async (ask) => {
      seen.push(ask);
      if (ask.look) throw new Error("down");
      return { ok: true };
    });
    try {
      expect(await readFileTool({ id: " x ", from: 2.7, other: 1 })).toEqual({ ok: true });
      expect(await readFileTool({ look: "色" })).toMatchObject({ ok: false, reason: "unavailable" });
      expect(seen).toEqual([{ id: "x", from: 2 }, { look: "色" }]);
    } finally {
      installFiles(null);
    }
    expect(await readFileTool({})).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("Bot と自動実行でも使え、読んだ中身は外の言葉として扱う", () => {
    expect([botToolNames({ autonomy: "observe", capabilities: [] }).has("read_file"), isUnattendedTool("read_file"), readsOutside("read_file")]).toEqual([true, true, true]);
  });
});
