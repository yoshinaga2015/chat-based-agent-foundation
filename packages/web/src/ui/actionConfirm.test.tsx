import { describe, expect, it } from "vitest";
import { readActionConfirm } from "./ActionConfirmDialog";

const confirm = {
  title: "同じものがあります",
  rows: [{ id: "a1", title: "既存の項目", detail: "a1・詳細", url: "https://example.com/a1", urlLabel: "元のページ" }],
  confirmLabel: "別のものとして進める",
  cancelLabel: "やめる",
  retry: { confirmed: true }
};

describe("操作の確認", () => {
  it("経路が渡した題・行・ボタンの文言と、送り直す項目をそのまま読む", () => {
    expect(readActionConfirm(confirm)).toEqual(confirm);
  });

  it("https でないリンクは行から外し、行そのものは残す", () => {
    const read = readActionConfirm({ ...confirm, rows: [{ ...confirm.rows[0], url: "javascript:alert(1)" }] });
    expect(read?.rows[0]).toEqual({ id: "a1", title: "既存の項目", detail: "a1・詳細" });
  });

  it("ボタンの文言か送り直す項目が欠けていれば確認にしない", () => {
    expect(readActionConfirm({ ...confirm, confirmLabel: "" })).toBeNull();
    expect(readActionConfirm({ ...confirm, retry: null })).toBeNull();
    expect(readActionConfirm(null)).toBeNull();
  });
});
