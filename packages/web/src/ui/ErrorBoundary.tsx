import { Button, Empty } from "@cloudflare/kumo";
import { Component, type ReactNode } from "react";

/** 画面の一部が描けなかったとき、そこだけを置き換える。ほかの画面へは移れる。 */
export class ErrorBoundary extends Component<{ children: ReactNode; /** 変わったら描き直す（画面を切り替えたとき）。 */ resetKey?: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidUpdate(previous: { resetKey?: string }): void {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render(): ReactNode {
    return this.state.failed ? <LoadFailure title="表示できませんでした" label="再読み込み" onRetry={() => globalThis.location.reload()} /> : this.props.children;
  }
}

/** 中身を読めなかった画面。読み込み中のまま止めず、やり直せるようにする。 */
export function LoadFailure(props: { title?: string; label?: string; onRetry: () => void }): ReactNode {
  return (
    <div role="alert" className="flex min-h-0 flex-1 items-center justify-center p-5">
      <Empty
        size="sm"
        className="w-full max-w-lg"
        title={props.title ?? "読み込めませんでした"}
        contents={<Button type="button" size="sm" variant="secondary" onClick={props.onRetry}>{props.label ?? "もう一度読み込む"}</Button>}
      />
    </div>
  );
}
