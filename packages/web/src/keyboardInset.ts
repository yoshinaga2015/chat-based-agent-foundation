import { useEffect } from "react";

/**
 * iPhone の Safari は、キーボードを出しても「レイアウトのビューポート」を縮めず、見た目のビューポートだけを縮める
 * （interactive-widget は未対応）。画面の下に貼り付けた入力欄（sticky / fixed）は、そのままだとキーボードの裏に隠れる。
 * 見た目のビューポートの下端とレイアウトのビューポートの下端の差が、キーボードが覆っている高さ。
 * ピンチで拡大しているときも見た目の高さは縮むので、倍率が 1 でないときは 0 にする。
 */
export function keyboardInset(layoutHeight: number, visual: { height: number; offsetTop: number; scale: number }): number {
  if (Math.abs(visual.scale - 1) > 0.01) return 0;
  const covered = layoutHeight - (visual.height + visual.offsetTop);
  return covered > 1 ? Math.round(covered) : 0;
}

/** 入力欄が貼り付くとき、キーボードの高さぶん持ち上げるための CSS 変数 --kb を、文書に設定する。 */
export function useKeyboardInset(): void {
  useEffect(() => {
    const visual = window.visualViewport;
    if (!visual) return;
    const root = document.documentElement;
    const update = () => {
      root.style.setProperty("--kb", `${keyboardInset(window.innerHeight, visual)}px`);
    };
    update();
    visual.addEventListener("resize", update);
    visual.addEventListener("scroll", update);
    return () => {
      visual.removeEventListener("resize", update);
      visual.removeEventListener("scroll", update);
      root.style.removeProperty("--kb");
    };
  }, []);
}
