/** サイトのログイン情報。鍵は FUDO_VAULT_KEY。MCP の鍵とは分け、平文では置かない。 */

const PREFIX = "vault:v2:";
const MIN_KEY_BYTES = 32;

export interface SealedVaultLogin {
  origin: string;
  /** 一覧に出すユーザーID。パスワードはここに置かない。旧記録には無い。 */
  account?: string;
  username: string;
  password: string;
}

export type VaultError =
  | "vault_key_missing"
  | "vault_key_short"
  | "vault_origin"
  | "vault_empty"
  | "vault_missing"
  | "vault_corrupt";

export type VaultField = "username" | "password";

export function httpsOrigin(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function vaultKeyFromEnv(
  env: Record<string, string | undefined> = envBag()
): string | undefined {
  const raw = env.FUDO_VAULT_KEY?.trim();
  return raw || undefined;
}

export function vaultOrigins(entries: readonly SealedVaultLogin[]): string[] {
  return entries.map((entry) => entry.origin);
}

export async function upsertVaultLogin(
  entries: readonly SealedVaultLogin[],
  input: { origin: string; username: string; password: string },
  keyMaterial: string | undefined = vaultKeyFromEnv()
): Promise<SealedVaultLogin[] | { error: VaultError }> {
  const origin = httpsOrigin(input.origin);
  if (!origin) return { error: "vault_origin" };
  const username = input.username.trim();
  const password = input.password;
  if (!username || !password) return { error: "vault_empty" };
  const key = keyBytes(keyMaterial);
  if ("error" in key) return key;
  const sealed: SealedVaultLogin = {
    origin,
    account: username,
    username: await seal(username, key.bytes, origin, "username"),
    password: await seal(password, key.bytes, origin, "password")
  };
  return [...entries.filter((entry) => entry.origin !== origin), sealed];
}

/** そのオリジンの暗号文を捨てる。サイトのアカウント自体は残る。 */
export function deleteVaultLogin(
  entries: readonly SealedVaultLogin[],
  originInput: string
): SealedVaultLogin[] | { error: VaultError } {
  const origin = httpsOrigin(originInput);
  if (!origin) return { error: "vault_origin" };
  if (!entries.some((entry) => entry.origin === origin)) return { error: "vault_missing" };
  return entries.filter((entry) => entry.origin !== origin);
}

/** 開いているページのオリジンと一致するログインだけ開ける。一致しなければ秘密は開かない。 */
export async function openVaultLogin(
  entries: readonly SealedVaultLogin[],
  pageUrl: string,
  keyMaterial: string | undefined = vaultKeyFromEnv()
): Promise<{ origin: string; username: string; password: string } | { error: VaultError }> {
  const origin = httpsOrigin(pageUrl);
  if (!origin) return { error: "vault_origin" };
  const entry = entries.find((item) => item.origin === origin);
  if (!entry) return { error: "vault_missing" };
  const key = keyBytes(keyMaterial);
  if ("error" in key) return key;
  try {
    return {
      origin,
      username: await open(entry.username, key.bytes, origin, "username"),
      password: await open(entry.password, key.bytes, origin, "password")
    };
  } catch {
    return { error: "vault_corrupt" };
  }
}

/** ログインしたオリジンを離れたか。ログイン前は離れない。 */
export function leavesVaultOrigin(pageUrl: string, loginOrigin: string | null): boolean {
  if (!loginOrigin) return false;
  return httpsOrigin(pageUrl) !== loginOrigin;
}

/** モデルへ返す文から、パスワード欄の値と今ターンで入れた文字列を除く。 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  const list = [...new Set(secrets.filter((secret) => secret.length > 0))].sort((a, b) => b.length - a.length);
  let out = text;
  for (const secret of list) out = out.split(secret).join("••••");
  return out;
}

export function loginFieldsExpression(usernameSelector: string, passwordSelector: string): string {
  return `(() => {
    const usernameSelector = ${JSON.stringify(usernameSelector)};
    const passwordSelector = ${JSON.stringify(passwordSelector)};
    const classify = (el) => {
      if (!el || !el.tagName) return "other";
      const tag = String(el.tagName).toUpperCase();
      const type = String((el.getAttribute && el.getAttribute("type")) || "text").toLowerCase();
      if (tag === "INPUT" && type === "password") return "password";
      if ((tag === "INPUT" || tag === "TEXTAREA") && type !== "password") return "username";
      return "other";
    };
    const all = (selector) => {
      try { return [...document.querySelectorAll(selector)]; }
      catch { return []; }
    };
    return {
      username: all(usernameSelector).filter((el) => classify(el) === "username").length,
      password: all(passwordSelector).filter((el) => classify(el) === "password").length
    };
  })()`;
}

export const PASSWORD_VALUES_EXPRESSION =
  `(() => [...document.querySelectorAll('input[type="password"]')].map((el) => el.value || "").filter((value) => value.length > 0))()`;

/** モデルへ返す結果。秘密は入れない。 */
export function vaultLoginReport(origin: string): { origin: string; filled: ["username", "password"] } {
  return { origin, filled: ["username", "password"] };
}

function keyBytes(material: string | undefined): { bytes: Uint8Array } | { error: VaultError } {
  const trimmed = material?.trim() ?? "";
  if (!trimmed) return { error: "vault_key_missing" };
  const bytes = vaultKeyBytes(trimmed);
  if (!bytes) return { error: "vault_key_short" };
  return { bytes };
}

/** base64url で 32 バイト以上ならそのバイト列。そうでなければ UTF-8 が 32 バイト以上のときだけ。短い合言葉は拒む。 */
export function vaultKeyBytes(material: string): Uint8Array | null {
  if (/^[A-Za-z0-9_-]+$/.test(material)) {
    try {
      const decoded = fromBase64Url(material);
      if (decoded.byteLength >= MIN_KEY_BYTES) return decoded;
    } catch {
      // UTF-8 の長さで見る。
    }
  }
  const utf8 = new TextEncoder().encode(material);
  if (utf8.byteLength >= MIN_KEY_BYTES) return utf8;
  return null;
}

async function seal(plain: string, keyMaterial: Uint8Array, origin: string, field: VaultField): Promise<string> {
  const key = await importKey(keyMaterial);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: bytesForSubtle(iv), additionalData: bytesForSubtle(fieldBinding(origin, field)) },
    key,
    bytesForSubtle(new TextEncoder().encode(plain))
  );
  return `${PREFIX}${base64Url(iv)}:${base64Url(new Uint8Array(cipher))}`;
}

async function open(sealed: string, keyMaterial: Uint8Array, origin: string, field: VaultField): Promise<string> {
  if (sealed.startsWith("vault:v1:") || !sealed.startsWith(PREFIX)) throw new Error("vault_corrupt");
  const body = sealed.slice(PREFIX.length);
  const sep = body.indexOf(":");
  if (sep <= 0) throw new Error("vault_corrupt");
  const key = await importKey(keyMaterial);
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytesForSubtle(fromBase64Url(body.slice(0, sep))),
      additionalData: bytesForSubtle(fieldBinding(origin, field))
    },
    key,
    bytesForSubtle(fromBase64Url(body.slice(sep + 1)))
  );
  return new TextDecoder().decode(plain);
}

function fieldBinding(origin: string, field: VaultField): Uint8Array {
  return new TextEncoder().encode(`${origin}\n${field}`);
}

async function importKey(material: Uint8Array): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", bytesForSubtle(material));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

function bytesForSubtle(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function envBag(): Record<string, string | undefined> {
  try {
    return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  } catch {
    return {};
  }
}
