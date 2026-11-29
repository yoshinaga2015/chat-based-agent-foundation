import { leavesVaultOrigin, loginFieldsExpression, PASSWORD_VALUES_EXPRESSION, redactSecrets } from "./vault";

type EvalPage = {
  evaluate: (expression: string) => Promise<unknown>;
};

export async function leaveVaultOrigin(
  pageUrl: string,
  loginOrigin: string | null,
  close: () => Promise<void>
): Promise<void> {
  if (!leavesVaultOrigin(pageUrl, loginOrigin)) return;
  await close();
  throw new Error("vault_origin_left");
}

export async function readLoginFields(
  page: EvalPage,
  usernameSelector: string,
  passwordSelector: string
): Promise<{ username: number; password: number }> {
  const raw = await page.evaluate(loginFieldsExpression(usernameSelector, passwordSelector));
  const row = raw && typeof raw === "object" ? (raw as { username?: unknown; password?: unknown }) : {};
  return {
    username: typeof row.username === "number" ? row.username : 0,
    password: typeof row.password === "number" ? row.password : 0
  };
}

export async function redactPasswordText(page: EvalPage, text: string): Promise<string> {
  const raw = await page.evaluate(PASSWORD_VALUES_EXPRESSION);
  const values = Array.isArray(raw) ? raw.filter((value): value is string => typeof value === "string" && value.length > 0) : [];
  return redactSecrets(text, values);
}
