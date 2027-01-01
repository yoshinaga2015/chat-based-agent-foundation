import { Banner } from "@cloudflare/kumo";
import { XIcon } from "@phosphor-icons/react";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { clearOpFailure, useOpFailure } from "./opFailure";

const SHOW_MS = 10_000;

/** 操作の失敗の知らせ。開いているダイアログの上にも出るよう、body の直下に置く。 */
export function OpFailureNotice(): ReactNode {
  const failure = useOpFailure();
  useEffect(() => {
    if (!failure) return;
    const timer = window.setTimeout(clearOpFailure, SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [failure]);
  if (!failure) return null;
  return createPortal(
    <div
      role="alert"
      className="fudo-notice-enter fixed inset-x-4 top-[calc(env(safe-area-inset-top)+1rem)] z-1000 mx-auto max-w-lg rounded-lg bg-kumo-base shadow-lg"
    >
      <Banner
        variant="error"
        title={failure.text}
        action={
          <span className="flex shrink-0 items-center gap-1">
            {failure.reload ? (
              <Banner.Action variant="ghost" type="button" onClick={() => globalThis.location.reload()}>
                再読み込み
              </Banner.Action>
            ) : null}
            <Banner.Action variant="ghost" type="button" icon={<XIcon />} aria-label="閉じる" title="閉じる" onClick={clearOpFailure} />
          </span>
        }
      />
    </div>,
    document.body
  );
}
