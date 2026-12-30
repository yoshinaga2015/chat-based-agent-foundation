import { describe, expect, it } from "vitest";
import { keyboardInset } from "./keyboardInset";

describe("keyboardInset", () => {
  it("キーボードがないときは 0", () => {
    expect(keyboardInset(754, { height: 754, offsetTop: 0, scale: 1 })).toBe(0);
  });
  it("見た目のビューポートが縮んだ分を返す", () => {
    expect(keyboardInset(754, { height: 420, offsetTop: 0, scale: 1 })).toBe(334);
  });
  it("見た目のビューポートが下へずれているときは、ずれた分を引く", () => {
    expect(keyboardInset(754, { height: 420, offsetTop: 100, scale: 1 })).toBe(234);
  });
  it("ツールバーほどの小さな差は、キーボードとみなさず 0", () => {
    expect(keyboardInset(754, { height: 700, offsetTop: 0, scale: 1 })).toBe(0);
    expect(keyboardInset(754, { height: 640, offsetTop: 0, scale: 1 })).toBe(0);
  });
  it("拡大中は 0", () => {
    expect(keyboardInset(754, { height: 300, offsetTop: 0, scale: 2 })).toBe(0);
  });
});
