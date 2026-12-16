import { describe, expect, it } from "vitest";
import { assetCacheControl, withAssetCache } from "./assetCache";

describe("画面の配信物のキャッシュ", () => {
  it("ハッシュ入りのファイルだけ長く残し、入口の HTML は毎回確かめる", () => {
    expect(assetCacheControl("/assets/index-abc.js")).toBe("private, max-age=31536000, immutable");
    expect(assetCacheControl("/pdfjs/cmaps/a.bcmap")).toBe("private, max-age=604800");
    expect(assetCacheControl("/")).toBeNull();
    expect(assetCacheControl("/index.html")).toBeNull();
  });

  it("無いファイルに返った HTML と、失敗は残さない", () => {
    const js = withAssetCache("/assets/a.js", new Response("x", { headers: { "content-type": "text/javascript" } }));
    expect(js.headers.get("cache-control")).toContain("immutable");
    const fallback = withAssetCache("/assets/old.js", new Response("<html>", { headers: { "content-type": "text/html" } }));
    expect(fallback.headers.get("cache-control")).toBeNull();
    const missing = withAssetCache("/assets/a.js", new Response("", { status: 404 }));
    expect(missing.headers.get("cache-control")).toBeNull();
  });
});
