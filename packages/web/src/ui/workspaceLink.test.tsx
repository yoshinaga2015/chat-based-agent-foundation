import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sanitizeUiParts } from "agent";
import { WorkspaceLinkPart } from "./WorkspaceLinkPart";

const part = { kind: "workspace_link" as const, title: "青い傘の店", detail: "s1・在庫あり", label: "店を開く", target: "shop:s1" };

describe("ワークスペースへの入口", () => {
  it("題と補足と、パックが決めた文言のボタンを出す", () => {
    const html = renderToStaticMarkup(<WorkspaceLinkPart part={part} />);
    expect(html).toContain("青い傘の店");
    expect(html).toContain("s1・在庫あり");
    expect(html).toMatch(/<button[^>]*>(?:<[^>]+>)*店を開く/);
  });

  it("保存から読むとき、行き先のない入口は落とす", () => {
    expect(sanitizeUiParts([part, { ...part, target: " " }, { kind: "workspace_link", title: "x" }])).toEqual([part]);
  });
});
