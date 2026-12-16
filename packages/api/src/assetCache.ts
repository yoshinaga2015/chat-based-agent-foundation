/**
 * 画面の配信物のキャッシュ。/assets/ はファイル名に中身のハッシュが入るので、端末に1年残して問い合わせもしない。
 * 入口の HTML は毎回確かめる（新しい版のファイル名を拾うため）。ログインの内側なので private にする。
 */
export function assetCacheControl(pathname: string): string | null {
  if (pathname.startsWith("/assets/")) return "private, max-age=31536000, immutable";
  if (pathname.startsWith("/pdfjs/")) return "private, max-age=604800";
  return null;
}

export function withAssetCache(pathname: string, response: Response): Response {
  // 無いファイルに SPA の HTML が返ったときは残さない（古い版のファイル名で HTML を1年抱えないため）。
  const html = (response.headers.get("content-type") ?? "").includes("text/html");
  const value = response.ok && !html ? assetCacheControl(pathname) : null;
  if (!value) return response;
  const next = new Response(response.body, response);
  next.headers.set("cache-control", value);
  return next;
}
