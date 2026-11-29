import { describe, expect, it } from "vitest";
import { parseCsv, previewKind } from "./kind";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("previewKind", () => {
  it("種類は Content-Type を優先し、無いときは拡張子で決める", () => {
    expect(previewKind("a.pdf", "application/pdf")).toBe("pdf");
    expect(previewKind("図面.PDF", "application/octet-stream")).toBe("pdf");
    expect(previewKind("proforma.xlsx", XLSX)).toBe("sheet");
    expect(previewKind("memo.md", "text/markdown")).toBe("markdown");
    expect(previewKind("rent.csv", "text/csv")).toBe("csv");
    expect(previewKind("note.txt", "text/plain")).toBe("text");
    expect(previewKind("page.html", "text/html")).toBe("text");
    expect(previewKind("photo.png", "image/png")).toBe("image");
    expect(previewKind("draft.docx", "application/octet-stream")).toBe("office");
    expect(previewKind("archive.zip", "application/zip")).toBe("none");
  });
});

describe("parseCsv", () => {
  it("列が揃った表だけ返す", () => {
    expect(parseCsv("名前,金額\n物件,\"1,200\"\n")).toEqual([
      ["名前", "金額"],
      ["物件", "1,200"]
    ]);
    expect(parseCsv("一行だけ")).toBeNull();
    expect(parseCsv("a,b\nc")).toBeNull();
  });
});
