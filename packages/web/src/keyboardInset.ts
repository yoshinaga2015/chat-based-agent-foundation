import { useEffect } from "react";

/**
 * iPhone の Safari は、キーボードを出しても「レイアウトのビューポート」を縮めず、見た目のビューポートだけを縮める
 * （interactive-widget は未対応）。画面の下に貼り付けた入力欄（sticky / fixed）は、そのままだとキーボードの裏に隠れる。
 * 見た目のビューポートの下端とレイアウトのビューポートの下端の差が、キーボードが覆っている高さ。
 * ピンチで拡大しているときも見た目の高さは縮むので、倍率が 1 でないときは 0 にする。
 * ブラウザの下のツールバーでも見た目の高さは数十 px 縮むので、キーボードとみなす下限（MIN_KEYBOARD）より小さい差は 0 にする。
 */
const MIN_KEYBOARD = 120;

export function keyboardInset(layoutHeight: number, visual: { height: number; offsetTop: number; scale: number }): number {
  if (Math.abs(visual.scale - 1) > 0.01) return 0;
  const covered = layoutHeight - (visual.height + visual.offsetTop);
  return covered >= MIN_KEYBOARD ? Math.round(covered) : 0;
}

/** 入力欄が貼り付くとき、キーボードの高さぶん持ち上げるための CSS 変数 --kb を、文書に設定する。 */
export function useKeyboardInset(): void {
  useEffect(() => {
    const visual = window.visualViewport;
    if (!visual) return;
    const root = document.documentElement;
    const update = () => {
      // 入力欄に文字を打てる状態のときだけ、キーボードが出ているとみなす。
      const active = document.activeElement;
      const typing = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement || (active instanceof HTMLElement && active.isContentEditable);
      root.style.setProperty("--kb", `${typing ? keyboardInset(window.innerHeight, visual) : 0}px`);
    };
    update();
    visual.addEventListener("resize", update);
    visual.addEventListener("scroll", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      visual.removeEventListener("resize", update);
      visual.removeEventListener("scroll", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      root.style.removeProperty("--kb");
    };
  }, []);
}
