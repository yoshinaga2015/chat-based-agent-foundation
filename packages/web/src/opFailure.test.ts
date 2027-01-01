import { afterEach, describe, expect, it, vi } from "vitest";
import { opFailureOf, PostError } from "./opFailure";

afterEach(() => {
  vi.unstubAllGlobals();
});

const VIEW = { threads: [], lines: [], cards: [] };

describe("画面の操作の失敗", () => {
  it("通信が切れたら再読み込みも勧め、サーバーのエラーならやり直しを勧める", () => {
    expect(opFailureOf(new TypeError("Failed to fetch"))?.reload).toBe(true);
    expect(opFailureOf(new PostError(500, null))?.reload).toBe(false);
    expect(opFailureOf(new PostError(403, "denied"))?.reload).toBe(true);
    expect(opFailureOf(new Error("stale_build"))).toBeNull();
  });

  it("エラーの応答を、画面の状態として渡さない", async () => {
    const { submit } = await import("./api");
    const seen: unknown[] = [];
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ reason: "speak_active" }), { status: 409 }));
    expect(await submit("/api/move", {}, (view) => seen.push(view))).toBe(false);
    vi.stubGlobal("fetch", async () => new Response("<html>", { status: 502 }));
    expect(await submit("/api/move", {}, (view) => seen.push(view))).toBe(false);
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    expect(await submit("/api/move", {}, (view) => seen.push(view))).toBe(false);
    expect(seen).toEqual([]);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(VIEW), { status: 200 }));
    expect(await submit("/api/move", {}, (view) => seen.push(view))).toBe(true);
    expect(seen).toEqual([VIEW]);
  });
});
