import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { groundRecordLinks, workspaceHref } from "agent";
import { ChatMarkdown, workspaceTarget } from "./ChatMarkdown";

describe("本文の記録へのリンク", () => {
  it("殻が確かめたリンクは、消毒のあとも画面の中を開く href のまま残る", () => {
    const { text } = groundRecordLinks("[青い傘の店](record:shop/s1) を直しました。", () => ({ title: "青い傘の店", label: "開く", target: "shop:s1" }));
    const html = renderToStaticMarkup(<ChatMarkdown text={text} />);
    expect(html).toContain(`href="${workspaceHref("shop:s1")}"`);
    expect(html).toContain(">青い傘の店</a>");
    expect(html).not.toContain("target=\"_blank\"");
  });

  it("href から場所を取り出す。壊れたものは null", () => {
    expect(workspaceTarget(workspaceHref("shop:s1"))).toBe("shop:s1");
    expect(workspaceTarget("#workspace=%E0%A4%A")).toBeNull();
    expect(workspaceTarget("#workspace=")).toBeNull();
    expect(workspaceTarget("https://example.com")).toBeNull();
  });
});
