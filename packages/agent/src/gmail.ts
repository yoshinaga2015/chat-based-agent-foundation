// 持ち主の Gmail から Gmail API（gmail.send）で送る。更新トークンからアクセストークンを取り、RFC 5322 の本文を送る。

export interface GmailCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface GmailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
}

export class GmailError extends Error {
  constructor(
    readonly step: "token" | "send",
    readonly status: number,
    readonly code: string
  ) {
    super(`gmail ${step} ${status} ${code}`);
  }
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/** 環境変数から資格情報を読む。1 つでも欠けていれば null。 */
export function gmailCredentials(env: Readonly<Record<string, string | undefined>>): GmailCredentials | null {
  const clientId = env.FUDO_GMAIL_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.FUDO_GMAIL_CLIENT_SECRET?.trim() ?? "";
  const refreshToken = env.FUDO_GMAIL_REFRESH_TOKEN?.trim() ?? "";
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null;
}

export async function gmailSend(
  credentials: GmailCredentials,
  message: GmailMessage,
  fetcher: typeof fetch = fetch
): Promise<{ id: string }> {
  const token = await fetcher(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token"
    }).toString()
  });
  const tokenBody = (await token.json().catch(() => ({}))) as { access_token?: unknown; error?: unknown };
  if (!token.ok || typeof tokenBody.access_token !== "string") {
    throw new GmailError("token", token.status, typeof tokenBody.error === "string" ? tokenBody.error : "no_access_token");
  }
  const sent = await fetcher(SEND_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${tokenBody.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: base64Url(utf8(rfc5322(message))) })
  });
  const sentBody = (await sent.json().catch(() => ({}))) as { id?: unknown; error?: { status?: unknown } };
  if (!sent.ok || typeof sentBody.id !== "string") {
    const code = typeof sentBody.error?.status === "string" ? sentBody.error.status : "no_message_id";
    throw new GmailError("send", sent.status, code);
  }
  return { id: sentBody.id };
}

/** 件名は RFC 2047 の B 符号化、本文は UTF-8 の base64。ヘッダへの改行の混入は拒む。 */
export function rfc5322(message: GmailMessage): string {
  for (const value of [message.from, message.to, message.subject]) {
    if (/[\r\n]/.test(value)) throw new Error("header contains newline");
  }
  const body = base64(utf8(message.text)).replace(/.{1,76}/g, (line) => `${line}\r\n`);
  return [
    `From: ${message.from}`,
    `To: ${message.to}`,
    `Subject: =?UTF-8?B?${base64(utf8(message.subject))}?=`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    body
  ].join("\r\n");
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64Url(bytes: Uint8Array): string {
  return base64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
