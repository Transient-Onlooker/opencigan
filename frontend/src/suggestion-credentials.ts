export type SavedCredential = { id: string; token: string; pendingDraft?: string };
export const credentialKey = 'opencigan:suggestion-author-credential';
export const credentialLimit = 20;

export function isCredential(value: unknown): value is SavedCredential {
  if (!value || typeof value !== 'object') return false;
  const { id, token } = value as Partial<SavedCredential>;
  return typeof id === 'string' && id.length === 24 && /^[A-Za-z0-9_-]+$/.test(id)
    && typeof token === 'string' && token.length === 43 && /^[A-Za-z0-9_-]+$/.test(token);
}

export function readCredentials(storage: Storage): SavedCredential[] {
  const raw = storage.getItem(credentialKey);
  if (!raw) return [];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return []; }
  const entries = (Array.isArray(data) ? data : [data]).filter(isCredential);
  return [...new Map(entries.map(({ id, token, pendingDraft }) => [id, {
    id, token, ...(typeof pendingDraft === 'string' && /^[a-f0-9]{64}$/.test(pendingDraft) ? { pendingDraft } : {}),
  }])).values()].slice(0, credentialLimit);
}

export function writeCredentials(storage: Storage, entries: SavedCredential[]) {
  if (entries.length) storage.setItem(credentialKey, JSON.stringify(entries));
  else storage.removeItem(credentialKey);
}

export function migrateCredentials(local: Storage, session: Storage) {
  const entries = readCredentials(local);
  const legacy = readCredentials(session);
  const ids = new Map(entries.map(entry => [entry.id, entry.token]));
  const remaining = legacy.filter(entry => {
    if (ids.has(entry.id)) return ids.get(entry.id) !== entry.token;
    if (entries.length >= credentialLimit) return true;
    entries.push(entry);
    ids.set(entry.id, entry.token);
    return false;
  });
  if (legacy.length) {
    writeCredentials(local, entries);
    writeCredentials(session, remaining);
  }
  return { entries, remaining };
}
