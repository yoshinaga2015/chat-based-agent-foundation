import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** 画面の版を決めてから api を読み込む（版はモジュールの読み込み時に決まる）。 */
async function loadApi(build: string) {
  vi.stubGlobal("__FUDO_BUILD_ID__", build);
  return import("./api");
}

describe("apiFetch", () => {
  it("画面の版を添え、呼び出し側のヘッダーも残す", async () => {
    const seen: Headers[] = [];
    vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
      seen.push(new Headers(init.headers));
      return new Response("{}", { status: 200 });
    });
    const { apiFetch } = await loadApi("abc-1");
    const response = await apiFetch("/api/workspace", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(response.status).toBe(200);
    expect(seen[0]?.get("x-fudo-build")).toBe("abc-1");
    expect(seen[0]?.get("content-type")).toBe("application/json");
  });

  it("版が古いと言われたら失敗させる", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ reason: "stale_build" }), { status: 412, headers: { "x-fudo-build": "new" } }));
    const { apiFetch } = await loadApi("old");
    // 再読み込みのバナーはブラウザの中だけで出る。ここでは要求が成功扱いにならないことだけを見る。
    await expect(apiFetch("/api/workspace", { method: "POST", body: "{}" })).rejects.toThrow();
  });
});
