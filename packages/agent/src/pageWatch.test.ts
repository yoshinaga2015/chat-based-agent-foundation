import { describe, expect, it } from "vitest";
import { checkPages, pageDiff } from "./pageWatch";
import type { BrowserFetchAdapter } from "./browser";

const url = "https://example.com/changelog";
const body = (rows: string[]) => ["# 変更の一覧", "この一覧には、公開したすべての変更を新しい順に載せています。", ...rows].join("\n");
const adapter = (markdown: string): BrowserFetchAdapter => async (target) => ({ url: target, markdown, truncated: false });

describe("ページの見張り", () => {
  it("増えた行と無くなった行だけを出す。空白と並びの違いは変化にしない", () => {
    expect(pageDiff("a\n\n b  c", "b c\na\nd")).toEqual({ added: ["d"], removed: [] });
    expect(pageDiff("a\nb", "b\na")).toEqual({ added: [], removed: [] });
  });

  it("前と同じなら何も言わず、変わったら増えた行を渡す", async () => {
    const before = [{ url, text: body(["- 12月の変更: 上限を直しました"]) }];
    const same = await checkPages([url], before, adapter(body(["- 12月の変更: 上限を直しました"])), {});
    expect(same).toMatchObject({ notes: [], failed: [] });
    const changed = await checkPages([url], before, adapter(body(["- 1月の変更: 新しい機能を足しました", "- 12月の変更: 上限を直しました"])), {});
    expect(changed.notes[0]).toContain("増えた行:\n- 1月の変更: 新しい機能を足しました");
    expect(changed.marks[0]!.text).toContain("1月の変更");
  });

  it("初めてのページと、読めなかったページは、変わっていないことにしない", async () => {
    expect((await checkPages([url], [], adapter(body(["- 1月"])), {})).notes[0]).toContain("初めて見る");
    const broken = await checkPages([url], [{ url, text: "x" }], async () => { throw new Error("timeout"); }, {});
    expect(broken).toMatchObject({ failed: [url], marks: [] });
    expect(broken.notes[0]).toContain("読めなかった");
  });

  it("手元の機器や社内の宛先は読まない", async () => {
    const out = await checkPages(["https://127.0.0.1/admin"], [], adapter(body(["- a"])), {});
    expect(out.failed).toEqual(["https://127.0.0.1/admin"]);
  });
});
