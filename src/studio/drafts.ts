import { tifoBlueprintSchema, type TifoBlueprint } from '../tifo/primitives/schema';

const DB_NAME = 'tifo-studio-drafts-v2';
const STORE_NAME = 'drafts';

function draftKey(stadium: string, tenantId?: string): string {
  return `${stadium}::${tenantId ?? 'default'}`;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export interface StoredDraft {
  blueprint: TifoBlueprint;
  savedAt: number;
}

export async function saveDraft(stadium: string, tenantId: string | undefined, blueprint: TifoBlueprint): Promise<void> {
  const key = draftKey(stadium, tenantId);
  const payload: StoredDraft = { blueprint, savedAt: Date.now() };
  try {
    const db = await openDb();
    if (db) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(payload, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return;
    }
  } catch {
    /* fallback below */
  }
  try {
    localStorage.setItem(`tifo_draft_${key}`, JSON.stringify(payload));
  } catch {
    /* ignore quota */
  }
}

export async function loadDraft(stadium: string, tenantId: string | undefined): Promise<StoredDraft | null> {
  const key = draftKey(stadium, tenantId);
  let raw: unknown = null;
  try {
    const db = await openDb();
    if (db) {
      raw = await new Promise<unknown>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      });
      db.close();
    }
  } catch {
    /* fallback below */
  }
  if (!raw) {
    try {
      const ls = localStorage.getItem(`tifo_draft_${key}`);
      if (ls) raw = JSON.parse(ls);
    } catch {
      /* ignore */
    }
  }
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as { blueprint?: unknown; savedAt?: number };
  const parsed = tifoBlueprintSchema.safeParse(candidate.blueprint);
  if (!parsed.success) return null;
  // Drop stale blob: textures across full page reloads (blob URLs don't survive browser restarts)
  const sanitized = stripDeadBlobUrls(parsed.data);
  return { blueprint: sanitized, savedAt: candidate.savedAt ?? Date.now() };
}

function stripDeadBlobUrls(bp: TifoBlueprint): TifoBlueprint {
  return {
    ...bp,
    elements: bp.elements.map((el) => {
      if (el.proceduralBanner?.artwork.source === 'image' && el.proceduralBanner.artwork.url.startsWith('blob:')) {
        return {
          ...el,
          proceduralBanner: {
            ...el.proceduralBanner,
            artwork: {
              source: 'text',
              text: bp.title.he || 'תפאורה',
              textColor: bp.palette[1]?.color ?? '#ffffff',
              backgroundColor: bp.palette[0]?.color ?? '#c8102e',
              fontWeight: 'black',
            },
          },
        };
      }
      return el;
    }),
  };
}
