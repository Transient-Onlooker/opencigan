// The recovery code never leaves the browser. Distinct HKDF outputs are used
// for server authentication and AES-GCM encryption.
const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const encoder = new TextEncoder();
const b64 = (bytes: Uint8Array) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
};
const unb64 = (text: string) => Uint8Array.from(atob(text), (x) => x.charCodeAt(0));
const url64 = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function newRecoveryCode(): string {
  return url64(crypto.getRandomValues(new Uint8Array(32)));
}

async function keys(code: string): Promise<{ capability: string; encryption: CryptoKey }> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('복구 코드가 올바르지 않아요.');
  const raw = unb64(code.replace(/-/g, '+').replace(/_/g, '/') + '=');
  if (raw.length !== 32 || url64(raw) !== code) throw new Error('복구 코드가 올바르지 않아요.');
  const root = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const params = (info: string): HkdfParams => ({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('OpenCigan cloud settings v1'), info: encoder.encode(info) });
  const auth = new Uint8Array(await crypto.subtle.deriveBits(params('authentication'), root, 256));
  const encryption = await crypto.subtle.deriveKey(params('encryption'), root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { capability: url64(auth), encryption };
}

async function request(code: string, method: string, payload?: object, beforeSend?: () => void, signal?: AbortSignal): Promise<any> {
  signal?.throwIfAborted();
  const { capability } = await keys(code);
  signal?.throwIfAborted();
  beforeSend?.();
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(`${base}/api/v1/cloud-settings`, {
    method, headers: { Authorization: `Bearer ${capability}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
    body: payload ? JSON.stringify(payload) : undefined, cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 404 && method === 'GET') return null;
  if (response.status === 409) throw new Error('다른 기기에서 변경됐어요. 다시 불러온 뒤 확인해 주세요.');
  if (response.status === 410) throw new Error('삭제된 복구 코드예요. 새 코드를 만들어 주세요.');
  if (!response.ok) throw new Error('클라우드 설정에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
  return response.json();
}

export async function readCloudSettings(code: string, signal?: AbortSignal): Promise<{ text: string; revision: number; updatedAt: number } | null> {
  const result = await request(code, 'GET', undefined, undefined, signal);
  signal?.throwIfAborted();
  if (!result) return null;
  if (!Number.isSafeInteger(result.revision) || result.revision < 1 || !Number.isSafeInteger(result.updatedAt) || typeof result.ciphertext !== 'string') throw new Error('저장된 설정을 읽을 수 없어요.');
  const bytes = unb64(result.ciphertext);
  if (bytes.length < 29 || bytes.length > 96 * 1024 || bytes[0] !== 1) throw new Error('지원하지 않는 설정 형식이에요.');
  const { encryption } = await keys(code);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(1, 13), additionalData: encoder.encode('opencigan-settings-v1') }, encryption, bytes.slice(13));
  signal?.throwIfAborted();
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(plaintext), revision: result.revision, updatedAt: result.updatedAt };
}

export async function saveCloudSettings(code: string, text: string, revision: number, beforeSend?: () => void): Promise<void> {
  const plain = encoder.encode(text);
  if (plain.length > 64 * 1024) throw new Error('설정은 64KB 이하여야 해요.');
  const { encryption } = await keys(code);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('opencigan-settings-v1') }, encryption, plain));
  const data = new Uint8Array(1 + iv.length + encrypted.length);
  data[0] = 1; data.set(iv, 1); data.set(encrypted, 13);
  await request(code, 'PUT', { revision, ciphertext: b64(data) }, beforeSend);
}

export async function deleteCloudSettings(code: string, revision: number, beforeSend?: () => void): Promise<void> {
  await request(code, 'DELETE', { revision }, beforeSend);
}
