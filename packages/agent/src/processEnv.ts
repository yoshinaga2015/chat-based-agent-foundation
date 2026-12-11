/**
 * Node（開発・テスト）の環境変数。Workers には process がないので undefined を返す。
 * Node の型定義に頼らず、globalThis から読む。
 */
export function processEnv(): Readonly<Record<string, string | undefined>> {
  const host = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return host.process?.env ?? {};
}
