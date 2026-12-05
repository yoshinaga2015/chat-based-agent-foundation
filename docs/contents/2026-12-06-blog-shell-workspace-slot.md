# [blog] ドメインの画面は、殻に語を書かずに差し込む

- 角度: 汎用エージェントの殻に、特定ドメインの画面を足すときの境界
- 想定読者: 同じ殻を複数の製品で使う実装者
- 根拠: `packages/web/src/workspace.ts`、`packages/web/src/App.tsx`、`packages/agent/src/domain.ts`、`packages/api/src/clock.ts`
- フック: ボタンのラベルを殻に書いた瞬間、その殻はもう汎用ではなくなる。

登録がなければボタンも面も出さない。ラベルとアイコンは登録側が渡す。時計の前の口も同じで、パックが何を揃えるかは殻が見ない。
