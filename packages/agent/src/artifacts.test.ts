import { describe, expect, it } from "vitest";
import { ARTIFACT_TITLE_MAX, artifactInput, removeArtifact, saveArtifactTool, upsertArtifact, type Artifact } from "./artifacts";
import type { SessionOp } from "./sessionTools";

const ids = (() => { let n = 0; return () => `art-${++n}`; })();

describe("Artifact", () => {
  it("作る。同じ source からは同じ Artifact を書き直す", () => {
    const first = upsertArtifact([], { title: "まとめ", body: "# 見出し", source: "record:r1" }, 1, ids);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const again = upsertArtifact(first.artifacts, { title: "まとめ2", body: "本文", source: "record:r1" }, 2, ids);
    expect(again.ok && again.artifacts).toEqual([{ id: first.id, title: "まとめ2", body: "本文", createdAt: 1, updatedAt: 2, source: "record:r1", history: [{ title: "まとめ", body: "# 見出し", at: 1 }] }]);
  });

  it("id があればその Artifact を書き直し、ない id は断る", () => {
    const list: Artifact[] = [{ id: "a1", title: "t", body: "b", createdAt: 1, updatedAt: 1 }];
    expect(upsertArtifact(list, { id: "a1", title: "新", body: "新しい本文" }, 5, ids)).toMatchObject({ ok: true, id: "a1" });
    expect(upsertArtifact(list, { id: "zz", title: "新", body: "x" }, 5, ids)).toMatchObject({ ok: false, reason: "record_not_found" });
    expect(removeArtifact(list, "a1")).toEqual([]);
  });

  it("題と本文を確かめる", () => {
    expect(artifactInput({ title: " ", body: "x" })).toMatchObject({ ok: false });
    expect(artifactInput({ title: "あ".repeat(ARTIFACT_TITLE_MAX + 1), body: "x" })).toMatchObject({ ok: false });
    expect(artifactInput({ title: "題", body: "  " })).toMatchObject({ ok: false });
    expect(artifactInput({ title: " 題 ", body: "本文" })).toEqual({ ok: true, value: { title: "題", body: "本文" } });
  });
});

describe("save_artifact", () => {
  const artifacts = [{ id: "a1", title: "既存" }];

  it("ターンの中では書かず、殻に保存を頼む", () => {
    const ops: SessionOp[] = [];
    expect(saveArtifactTool({ artifacts }, ops, { title: "週の報告", body: "- 1件" })).toMatchObject({ ok: true, accepted: true });
    expect(ops).toEqual([{ kind: "artifact_save", title: "週の報告", body: "- 1件", newId: expect.stringMatching(/^art-/) }]);
  });

  it("record を渡すと、パックが書き出した題と本文で保存する", () => {
    const ops: SessionOp[] = [];
    const out = saveArtifactTool({ artifacts, exportRecord: (id) => (id === "r1" ? { title: "記録 r1", body: "| a | b |" } : null) }, ops, { record: "r1" });
    expect(out).toMatchObject({ ok: true });
    expect(ops).toEqual([{ kind: "artifact_save", title: "記録 r1", body: "| a | b |", source: "record:r1", newId: expect.stringMatching(/^art-/) }]);
    expect(saveArtifactTool({ artifacts, exportRecord: () => null }, [], { record: "nope" })).toMatchObject({ ok: false, reason: "record_not_found" });
  });

  it("一覧と削除。共有リンクは作れない", () => {
    const ops: SessionOp[] = [];
    expect(saveArtifactTool({ artifacts }, ops, { op: "list" })).toEqual({ ok: true, artifacts: [{ id: "a1", title: "既存" }] });
    expect(saveArtifactTool({ artifacts }, ops, { op: "delete", id: "a1" })).toMatchObject({ ok: true });
    expect(ops).toEqual([{ kind: "artifact_delete", id: "a1" }]);
    expect(String((saveArtifactTool({ artifacts }, [], { title: "t", body: "b" }) as { note: string }).note)).toContain("チャットからは作れない");
  });

  it("Artifact を渡されていない対話では使えない", () => {
    expect(saveArtifactTool({}, [], { title: "t", body: "b" })).toMatchObject({ ok: false, reason: "unavailable" });
  });
});

describe("前の版", () => {
  it("書き直すと前の版を残し、中身が同じなら版を増やさない。残すのは上限まで", () => {
    let list: Artifact[] = [{ id: "a1", title: "t", body: "v0", createdAt: 1, updatedAt: 1 }];
    for (let index = 1; index <= 12; index += 1) {
      const saved = upsertArtifact(list, { id: "a1", title: "t", body: `v${index}` }, 1 + index);
      if (!saved.ok) throw new Error("save");
      list = saved.artifacts;
    }
    expect(list[0]?.body).toBe("v12");
    expect(list[0]?.history?.map((row) => row.body)).toEqual(["v11", "v10", "v9", "v8", "v7", "v6", "v5", "v4", "v3", "v2"]);
    const same = upsertArtifact(list, { id: "a1", title: "t", body: "v12" }, 99);
    expect(same.ok && same.artifacts[0]?.history?.length).toBe(10);
    expect(same.ok && same.artifacts[0]?.updatedAt).toBe(13);
  });
});
