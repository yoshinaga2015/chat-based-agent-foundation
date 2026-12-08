import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanHitlBanner } from "./hitl";

const base = { pendingDelete: null, pendingMcp: null, pendingWorkflow: null, onPlan: () => undefined };

describe("承認待ちの見出し", () => {
  it("パックの保留は、本文の書き出しによらず変更の承認待ちと出す", () => {
    const html = renderToStaticMarkup(<PlanHitlBanner {...base} pendingPlan="記録 a1 を消す" pendingHeld />);
    expect(html).toContain("変更の承認待ち");
  });

  it("保留でない計画は実行計画の承認待ち", () => {
    const html = renderToStaticMarkup(<PlanHitlBanner {...base} pendingPlan="調べてから書く" />);
    expect(html).toContain("実行計画の承認待ち");
  });
});
