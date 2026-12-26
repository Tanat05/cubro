const TILE_SIZE = 256;
const MAX_CACHED_TILES = 48;
const TERRARIUM_URL = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

const tileCache = new Map<string, Float32Array>();
const inFlight = new Map<string, Promise<Float32Array | null>>();

function tileKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

function evictIfNeeded(): void {
  while (tileCache.size > MAX_CACHED_TILES) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey === undefined) break;
    tileCache.delete(oldestKey);
  }
}

export function pickDemZoom(mapZoom: number): number {
  return Math.max(8, Math.min(13, Math.floor(mapZoom - 2)));
}

function loadTerrariumTile(z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = tileKey(z, x, y);
  const existing = tileCache.get(key);
  if (existing) {
    // Refresh LRU order
    tileCache.delete(key);
    tileCache.set(key, existing);
    return Promise.resolve(existing);
  }

  const pending = inFlight.get(key);
  if (pending) return pending;

  const promise = new Promise<Float32Array | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = TILE_SIZE;
        canvas.height = TILE_SIZE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
        const rgba = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
        const heights = new Float32Array(TILE_SIZE * TILE_SIZE);
        for (let i = 0; i < TILE_SIZE * TILE_SIZE; i++) {
          const idx = i * 4;
          heights[i] = rgba[idx] * 256 + rgba[idx + 1] + rgba[idx + 2] / 256 - 32768;
        }
        tileCache.set(key, heights);
        evictIfNeeded();
        resolve(heights);
      } catch {
        resolve(null);
      } finally {
        inFlight.delete(key);
      }
    };
    img.onerror = () => {
      inFlight.delete(key);
      resolve(null);
    };
    img.src = TERRARIUM_URL(z, x, y);
  });

  inFlight.set(key, promise);
  return promise;
}

/**
 * Ensures all AWS Terrarium DEM tiles covering the given Mercator block bounds
 * are fetched and decoded. Invokes `onLoaded` if any new tiles arrived.
 */
export function ensureTerrariumTilesForBounds(
  minBx: number,
  minBy: number,
  maxBx: number,
  maxBy: number,
  worldBlocks: number,
  demZ: number,
  onLoaded: () => void,
): void {
  const numTiles = 1 << demZ;
  const maxTileIdx = numTiles - 1;

  const tx0 = Math.max(0, Math.min(maxTileIdx, Math.floor((minBx / worldBlocks) * numTiles)));
  const tx1 = Math.max(0, Math.min(maxTileIdx, Math.floor((maxBx / worldBlocks) * numTiles)));
  const ty0 = Math.max(0, Math.min(maxTileIdx, Math.floor((minBy / worldBlocks) * numTiles)));
  const ty1 = Math.max(0, Math.min(maxTileIdx, Math.floor((maxBy / worldBlocks) * numTiles)));

  const toFetch: Promise<Float32Array | null>[] = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const key = tileKey(demZ, tx, ty);
      if (!tileCache.has(key)) {
        toFetch.push(loadTerrariumTile(demZ, tx, ty));
      }
    }
  }

  if (toFetch.length === 0) return;
  void Promise.all(toFetch).then((results) => {
    if (results.some((r) => r !== null)) {
      onLoaded();
    }
  });
}

/**
 * Samples integer terrain elevation in 1m Minecraft blocks (clamped 0..220)
 * from the cached Terrarium DEM tiles. Returns null if the tile is not yet cached.
 */
export function sampleElevationBlocks(
  bx: number,
  by: number,
  worldBlocks: number,
  demZ: number,
): number | null {
  const numTiles = 1 << demZ;
  const u = (bx / worldBlocks) * numTiles;
  const v = (by / worldBlocks) * numTiles;

  const tx = Math.max(0, Math.min(numTiles - 1, Math.floor(u)));
  const ty = Math.max(0, Math.min(numTiles - 1, Math.floor(v)));
  const tile = tileCache.get(tileKey(demZ, tx, ty));
  if (!tile) return null;

  const px = Math.max(0, Math.min(TILE_SIZE - 1, Math.floor((u - tx) * TILE_SIZE)));
  const py = Math.max(0, Math.min(TILE_SIZE - 1, Math.floor((v - ty) * TILE_SIZE)));
  const meters = tile[py * TILE_SIZE + px];
  if (!Number.isFinite(meters)) return null;

  return Math.max(0, Math.min(220, Math.round(meters)));
}

export function lngLatToMercatorBlock(
  lng: number,
  lat: number,
  worldBlocks: number,
): [number, number] {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const x = (lng + 180) / 360;
  const latRad = (clampedLat * Math.PI) / 180;
  const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / (2 * Math.PI);
  return [x * worldBlocks, y * worldBlocks];
}

export function sampleElevationAtLngLat(
  lng: number,
  lat: number,
  worldBlocks: number,
  mapZoom: number,
): number {
  const demZ = pickDemZoom(mapZoom);
  const [bx, by] = lngLatToMercatorBlock(lng, lat, worldBlocks);
  return sampleElevationBlocks(bx, by, worldBlocks, demZ) ?? 0;
}

export function computeElevationOffsetPx(
  mapZoom: number,
  pitchDeg: number,
  elevBlocks: number,
  worldBlocks: number,
): number {
  const pxPerBlock = (512 * Math.pow(2, mapZoom)) / worldBlocks;
  const sinPitch = Math.sin((Math.max(0, pitchDeg) * Math.PI) / 180);
  return -Math.round(elevBlocks * pxPerBlock * sinPitch);
}

