import JSZip from 'jszip';

export const BLOCK_KEYS = [
  'grass_block_top',
  'oak_leaves',
  'sand',
  'water_still',
  'dirt_path_top',
  'cobblestone',
  'stone',
  'stone_bricks',
  'deepslate_tiles',
  'oak_planks',
  'spruce_planks',
  'oak_log',
  'bricks',
  'terracotta',
  'hay_block_top',
  'glass',
  'glowstone',
  'gray_concrete',
  'black_concrete',
  'white_concrete',
  'snow',
] as const;

export type BlockKey = (typeof BLOCK_KEYS)[number];

export interface LoadedTexturePack {
  name: string;
  matchedCount: number;
  totalKeys: number;
  textures: Partial<Record<BlockKey, string>>;
}

const DB_NAME = 'cubro_texture_pack_db';
const STORE_NAME = 'packs';
const RECORD_KEY = 'active';
const BLOCK_KEY_SET = new Set<string>(BLOCK_KEYS);

function openPackDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('INDEXED_DB_UNAVAILABLE'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('INDEXED_DB_OPEN_FAILED'));
  });
}

async function decodePngToDataUrl(blob: Blob): Promise<string> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_UNAVAILABLE');

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      const side = Math.max(1, Math.min(bitmap.width, bitmap.height));
      canvas.width = side;
      canvas.height = side;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0, side, side, 0, 0, side, side);
      return canvas.toDataURL('image/png');
    } finally {
      bitmap.close();
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
      el.src = url;
    });
    const side = Math.max(1, Math.min(img.naturalWidth, img.naturalHeight));
    canvas.width = side;
    canvas.height = side;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, side, side, 0, 0, side, side);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function extractBlockKey(entryPath: string): BlockKey | null {
  const normalized = entryPath.replace(/\\/g, '/').toLowerCase();
  const match = normalized.match(/(?:^|\/)textures\/blocks?\/([^/]+)\.png$/);
  if (!match) return null;
  const key = match[1];
  return BLOCK_KEY_SET.has(key) ? (key as BlockKey) : null;
}

export async function loadTexturePackFromArchive(
  file: File | Blob,
  fileName?: string,
): Promise<LoadedTexturePack> {
  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);
  const textures: Partial<Record<BlockKey, string>> = {};
  const tasks: Promise<void>[] = [];

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    const key = extractBlockKey(relativePath);
    if (!key || textures[key]) return;
    tasks.push(
      (async () => {
        const raw = await entry.async('blob');
        const pngBlob = raw.type ? raw : new Blob([raw], { type: 'image/png' });
        textures[key] = await decodePngToDataUrl(pngBlob);
      })(),
    );
  });

  await Promise.all(tasks);

  const matchedCount = Object.keys(textures).length;
  if (matchedCount === 0) {
    throw new Error('NO_MINECRAFT_TEXTURES');
  }

  const displayName =
    fileName ?? (file instanceof File ? file.name : 'Minecraft Pack');

  return {
    name: displayName,
    matchedCount,
    totalKeys: BLOCK_KEYS.length,
    textures,
  };
}

export async function saveTexturePackArchive(file: File): Promise<void> {
  const db = await openPackDb();
  try {
    const buffer = await file.arrayBuffer();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(
        { name: file.name, type: file.type || 'application/java-archive', buffer },
        RECORD_KEY,
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('INDEXED_DB_WRITE_FAILED'));
    });
  } finally {
    db.close();
  }
}

export async function restoreSavedTexturePack(): Promise<LoadedTexturePack | null> {
  try {
    const db = await openPackDb();
    const record = await new Promise<
      { name: string; type: string; buffer: ArrayBuffer } | undefined
    >((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('INDEXED_DB_READ_FAILED'));
    }).finally(() => {
      db.close();
    });

    if (!record || !record.buffer) return null;
    const blob = new Blob([record.buffer], { type: record.type || 'application/zip' });
    return await loadTexturePackFromArchive(blob, record.name);
  } catch {
    return null;
  }
}

export async function clearSavedTexturePack(): Promise<void> {
  try {
    const db = await openPackDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('INDEXED_DB_DELETE_FAILED'));
    }).finally(() => {
      db.close();
    });
  } catch {
    // Ignore storage cleanup errors
  }
}

export function getDefaultBlockTextureUrl(key: BlockKey): string {
  return `./textures/blocks/${key}.png`;
}
