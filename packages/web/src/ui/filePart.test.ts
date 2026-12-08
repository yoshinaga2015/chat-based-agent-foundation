import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { FilePart, formatBytes } from "./parts";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("ファイルの部品", () => {
  it("同じ配信元のリンクを、ファイル名付きのダウンロードにする", () => {
    const html = renderToStaticMarkup(
      createElement(FilePart, {
        part: { kind: "file", name: "report-1.xlsx", media: XLSX, byteLength: 48_300, href: "/api/report.xlsx?id=1" }
      })
    );
    expect(html).toContain('href="/api/report.xlsx?id=1"');
    expect(html).toContain('download="report-1.xlsx"');
    expect(html).toContain("report-1.xlsxをダウンロード");
    expect(html).toContain("report-1.xlsxを開く");
    expect(html).toContain("47.2 KB");
  });

  it("外部のリンクは描かない", () => {
    const html = renderToStaticMarkup(
      createElement(FilePart, {
        part: { kind: "file", name: "a.xlsx", media: XLSX, byteLength: 1, href: "https://evil.example/a.xlsx" }
      })
    );
    expect(html).toBe("");
  });

  it("大きさは B、KB、MB で書く", () => {
    expect(formatBytes(900)).toBe("900 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
