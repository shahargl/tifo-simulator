import { tifoBlueprintSchema, type TifoBlueprint } from '../tifo/primitives/schema';

const DB_NAME = 'tifo-studio-drafts-v2';
const DB_VERSION = 2;
const STORE_NAME = 'drafts';
const IMAGES_STORE = 'images';
const IDB_IMG_PREFIX = 'idb-img://';

const blobUrlToImageId = new Map<string, string>();
const activeManagedBlobUrls = new Set<string>();

/** Register a locally created blob: URL with its IndexedDB image ID so drafts survive full reloads. */
export function registerManagedBlobUrl(blobUrl: string, imageId: string): void {
  blobUrlToImageId.set(blobUrl, imageId);
  activeManagedBlobUrls.add(blobUrl);
}

/** Revoke managed blob: URLs no longer referenced by the current blueprint. */
export function revokeUnusedBlobUrls(keepUrls?: ReadonlySet<string>): void {
  for (const url of [...activeManagedBlobUrls]) {
    if (keepUrls?.has(url)) continue;
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
    activeManagedBlobUrls.delete(url);
    blobUrlToImageId.delete(url);
  }
}

function draftKey(stadium: string, tenantId?: string): string {
  return `${stadium}::${tenantId ?? 'default'}`;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      if (!db.objectStoreNames.contains(IMAGES_STORE)) db.createObjectStore(IMAGES_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function saveLocalImageBlob(imageId: string, blob: Blob): Promise<void> {
  try {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGES_STORE, 'readwrite');
      tx.objectStore(IMAGES_STORE).put(blob, imageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* non-fatal: blob URL still works for current session */
  }
}

async function loadLocalImageBlob(db: IDBDatabase, imageId: string): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(IMAGES_STORE, 'readonly');
      const req = tx.objectStore(IMAGES_STORE).get(imageId);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface StoredDraft {
  blueprint: TifoBlueprint;
  savedAt: number;
}

function dehydrateBlobUrls(bp: TifoBlueprint): TifoBlueprint {
  return {
    ...bp,
    elements: bp.elements.map((el) => {
      if (el.proceduralBanner?.artwork.source === 'image' && el.proceduralBanner.artwork.url.startsWith('blob:')) {
        const imgId = blobUrlToImageId.get(el.proceduralBanner.artwork.url);
        if (imgId) {
          return {
            ...el,
            proceduralBanner: {
              ...el.proceduralBanner,
              artwork: { ...el.proceduralBanner.artwork, url: `${IDB_IMG_PREFIX}${imgId}` },
            },
          };
        }
      }
      return el;
    }),
  };
}

export async function saveDraft(stadium: string, tenantId: string | undefined, blueprint: TifoBlueprint): Promise<void> {
  const key = draftKey(stadium, tenantId);
  const storable = dehydrateBlobUrls(blueprint);
  const payload: StoredDraft = { blueprint: storable, savedAt: Date.now() };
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
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    if (db) {
      raw = await new Promise<unknown>((resolve) => {
        const tx = db!.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      });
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
  if (!raw || typeof raw !== 'object') {
    db?.close();
    return null;
  }
  const candidate = raw as { blueprint?: unknown; savedAt?: number };
  const parsed = tifoBlueprintSchema.safeParse(candidate.blueprint);
  if (!parsed.success) {
    db?.close();
    return null;
  }

  // Re-hydrate persisted idb-img:// blobs into fresh blob: URLs, and fall back to text for any dead blob: URLs
  const hydrated = await hydrateOrStripBlobs(parsed.data, db);
  db?.close();
  return { blueprint: hydrated, savedAt: candidate.savedAt ?? Date.now() };
}

async function hydrateOrStripBlobs(bp: TifoBlueprint, db: IDBDatabase | null): Promise<TifoBlueprint> {
  const elements = await Promise.all(
    bp.elements.map(async (el) => {
      if (el.proceduralBanner?.artwork.source !== 'image') return el;
      const url = el.proceduralBanner.artwork.url;
      if (url.startsWith(IDB_IMG_PREFIX)) {
        const imageId = url.slice(IDB_IMG_PREFIX.length);
        const blob = db ? await loadLocalImageBlob(db, imageId) : null;
        if (blob) {
          const blobUrl = URL.createObjectURL(blob);
          registerManagedBlobUrl(blobUrl, imageId);
          return {
            ...el,
            proceduralBanner: {
              ...el.proceduralBanner,
              artwork: { ...el.proceduralBanner.artwork, url: blobUrl },
            },
          };
        }
        return fallbackBannerToText(el, bp);
      }
      if (url.startsWith('blob:')) {
        return fallbackBannerToText(el, bp);
      }
      return el;
    }),
  );
  return { ...bp, elements };
}

function fallbackBannerToText(el: TifoBlueprint['elements'][number], bp: TifoBlueprint): TifoBlueprint['elements'][number] {
  if (!el.proceduralBanner) return el;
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
