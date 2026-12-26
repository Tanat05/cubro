import type {
  AddLayerObject,
  Map as MapLibreMap,
} from 'maplibre-gl';
import {
  getDefaultBlockTextureUrl,
  type BlockKey,
  type LoadedTexturePack,
} from '../textures/texturePackStore';

const GROUND_TEX_KEYS: BlockKey[] = [
  'grass_block_top',
  'oak_leaves',
  'water_still',
  'sand',
  'snow',
  'dirt_path_top',
  'stone',
  'cobblestone',
  'gray_concrete',
];

const registeredSizes = new WeakMap<MapLibreMap, Map<string, number>>();

export function groundTexId(key: BlockKey): string {
  return `cubro_${key}`;
}

/**
 * Loads a 16×16 block PNG (either custom data URL or built-in asset) and
 * upscales via strict nearest-neighbor so MapLibre renders crisp pixel edges.
 */
export async function loadBlockImageData(
  url: string,
  targetSize = 64,
): Promise<ImageData> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`TEXTURE_LOAD_FAILED:${url}`));
    el.src = url;
  });

  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_UNAVAILABLE');

  const side = Math.max(1, Math.min(img.naturalWidth || 16, img.naturalHeight || 16));
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, targetSize, targetSize);
  ctx.drawImage(img, 0, 0, side, side, 0, 0, targetSize, targetSize);
  return ctx.getImageData(0, 0, targetSize, targetSize);
}

function setPatternImage(
  map: MapLibreMap,
  id: string,
  imgData: ImageData,
  pixelRatio = 4,
): void {
  let sizes = registeredSizes.get(map);
  if (!sizes) {
    sizes = new Map<string, number>();
    registeredSizes.set(map, sizes);
  }
  const prevSize = sizes.get(id);
  const nextSize = imgData.width * 10000 + imgData.height;

  if (map.hasImage(id)) {
    if (prevSize === nextSize) {
      map.updateImage(id, imgData);
      return;
    }
    map.removeImage(id);
  }
  map.addImage(id, imgData, { pixelRatio });
  sizes.set(id, nextSize);
}

/**
 * Registers (or hot-swaps) all ground block textures into MapLibre's sprite atlas.
 * At 64×64 with pixelRatio=4, each block repeats every 16 logical px (matching a
 * crisp 1m × 1m feel at street zoom while staying razor-sharp).
 */
export async function registerGroundTextures(
  map: MapLibreMap,
  customPack: LoadedTexturePack | null,
): Promise<void> {
  await Promise.all(
    GROUND_TEX_KEYS.map(async (key) => {
      const url = customPack?.textures[key] ?? getDefaultBlockTextureUrl(key);
      try {
        const imgData = await loadBlockImageData(url, 64);
        setPatternImage(map, groundTexId(key), imgData, 4);
      } catch {
        // Fallback to built-in default if custom entry failed to decode
        if (customPack?.textures[key]) {
          try {
            const fallbackData = await loadBlockImageData(
              getDefaultBlockTextureUrl(key),
              64,
            );
            setPatternImage(map, groundTexId(key), fallbackData, 4);
          } catch {
            // Skip unavailable texture
          }
        }
      }
    }),
  );
}

function detectVectorSourceId(map: MapLibreMap): string {
  const style = map.getStyle();
  if (!style) return 'openmaptiles';

  const preferredLayer = style.layers?.find(
    (l) =>
      'source' in l &&
      typeof l.source === 'string' &&
      'source-layer' in l &&
      (l['source-layer'] === 'water' ||
        l['source-layer'] === 'landcover' ||
        l['source-layer'] === 'landuse'),
  );
  if (preferredLayer && 'source' in preferredLayer && typeof preferredLayer.source === 'string') {
    return preferredLayer.source;
  }

  for (const [id, src] of Object.entries(style.sources ?? {})) {
    if (src && src.type === 'vector') return id;
  }
  return 'openmaptiles';
}

export const GROUND_QUERY_LAYER_IDS: readonly string[] = [
  'cubro-ground-urban-color',
  'cubro-ground-farmland-color',
  'cubro-ground-park-color',
  'cubro-ground-landcover-color',
  'cubro-ground-water-color',
  'cubro-ground-waterway-line',
];

function findGroundAnchorLayerId(map: MapLibreMap): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id.startsWith('cubro-ground-') || layer.id.startsWith('cubro-voxel-')) continue;
    const srcLayer =
      'source-layer' in layer && typeof layer['source-layer'] === 'string'
        ? layer['source-layer']
        : '';
    if (
      srcLayer === 'transportation' ||
      srcLayer === 'building' ||
      srcLayer === 'transportation_name' ||
      srcLayer === 'poi' ||
      srcLayer === 'place' ||
      srcLayer === 'water_name'
    ) {
      return layer.id;
    }
    if (/(tunnel|road|bridge|rail|highway|building|label|symbol)/i.test(layer.id)) {
      return layer.id;
    }
  }
  return undefined;
}

export function findWaterAnchorLayerId(map: MapLibreMap): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  let lastWaterIdx = -1;
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (layer.id.startsWith('cubro-ground-') || layer.id.startsWith('cubro-voxel-')) continue;
    const srcLayer =
      'source-layer' in layer && typeof layer['source-layer'] === 'string'
        ? layer['source-layer']
        : '';
    if (srcLayer === 'water' || layer.id === 'water') {
      lastWaterIdx = i;
    }
  }
  if (lastWaterIdx >= 0 && lastWaterIdx + 1 < layers.length) {
    return layers[lastWaterIdx + 1].id;
  }
  return findGroundAnchorLayerId(map);
}

/**
 * Finds the first non-tunnel road/bridge/building/label layer so the voxel ground
 * renders strictly ABOVE all base map landcover (sand/beach/forest), landuse,
 * park, aeroway, water, and waterway layers, and strictly BELOW surface roads,
 * bridges, buildings, and labels.
 */
export function findVoxelGroundAnchorLayerId(map: MapLibreMap): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id.startsWith('cubro-')) continue;
    if (/tunnel/i.test(layer.id)) continue;

    const srcLayer =
      'source-layer' in layer && typeof layer['source-layer'] === 'string'
        ? layer['source-layer']
        : '';
    if (
      srcLayer === 'transportation' ||
      srcLayer === 'building' ||
      srcLayer === 'transportation_name' ||
      srcLayer === 'poi' ||
      srcLayer === 'place' ||
      srcLayer === 'water_name'
    ) {
      return layer.id;
    }
    if (/(road|bridge|rail|highway|building|label|symbol)/i.test(layer.id)) {
      return layer.id;
    }
  }
  return findWaterAnchorLayerId(map);
}

export const BUILDING_QUERY_LAYER_ID = 'cubro-building-query';
export const ROAD_QUERY_LAYER_ID = 'cubro-road-query';

/**
 * Finds the first non-`cubro-` symbol layer so 3D voxel buildings render
 * above ground and roads while remaining below place/road labels.
 */
export function findVoxelBuildingAnchorLayerId(map: MapLibreMap): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id.startsWith('cubro-')) continue;
    if (layer.type === 'symbol') {
      return layer.id;
    }
  }
  return undefined;
}

/**
 * Adds biome-color ground fallback layers that also serve as queryable vector
 * sources for the world-locked 1m × 1m voxel ground custom layer.
 * Screen-space `*-pattern` layers are intentionally omitted so block textures
 * scale strictly in world meters rather than screen pixels.
 */
export function applyGroundBlockLayers(map: MapLibreMap): void {
  const sourceId = detectVectorSourceId(map);
  const beforeId = findGroundAnchorLayerId(map);
  const waterBeforeId = findWaterAnchorLayerId(map);

  const ensureLayer = (spec: AddLayerObject, anchorId: string | undefined = beforeId) => {
    if (map.getLayer(spec.id)) return;
    map.addLayer(spec, anchorId);
  };

  // 1. Base ground (grass biome everywhere underneath landcover/landuse)
  ensureLayer({
    id: 'cubro-ground-base-color',
    type: 'background',
    paint: {
      'background-color': '#78b03e',
    },
  });

  // 2. Urban / residential / commercial / industrial ground
  ensureLayer({
    id: 'cubro-ground-urban-color',
    type: 'fill',
    source: sourceId,
    'source-layer': 'landuse',
    filter: [
      'in',
      ['get', 'class'],
      ['literal', ['residential', 'commercial', 'retail', 'industrial', 'suburb', 'railway']],
    ],
    paint: {
      'fill-color': [
        'match',
        ['get', 'class'],
        ['industrial', 'railway'],
        '#6e7175',
        ['commercial', 'retail'],
        '#919496',
        '#9ea19e',
      ],
      'fill-opacity': 0.92,
    },
  });

  // 3. Farmland & sandy dirt paths
  ensureLayer({
    id: 'cubro-ground-farmland-color',
    type: 'fill',
    source: sourceId,
    'source-layer': 'landuse',
    filter: ['in', ['get', 'class'], ['literal', ['farmland', 'farmyard', 'quarry']]],
    paint: {
      'fill-color': '#a3894e',
    },
  });

  // 4. Parks, pitches, cemeteries, grass landuse
  ensureLayer({
    id: 'cubro-ground-park-color',
    type: 'fill',
    source: sourceId,
    'source-layer': 'landuse',
    filter: [
      'in',
      ['get', 'class'],
      ['literal', ['park', 'cemetery', 'pitch', 'stadium', 'playground', 'grass', 'meadow', 'village_green']],
    ],
    paint: {
      'fill-color': '#78b53e',
    },
  });

  // 5. Landcover: wood, grass, wetland, sand, ice/snow, farmland, rock
  ensureLayer({
    id: 'cubro-ground-landcover-color',
    type: 'fill',
    source: sourceId,
    'source-layer': 'landcover',
    filter: ['in', ['get', 'class'], ['literal', ['wood', 'grass', 'wetland', 'sand', 'ice', 'snow', 'farmland', 'rock']]],
    paint: {
      'fill-color': [
        'match',
        ['get', 'class'],
        'wood',
        '#3b6e24',
        ['sand'],
        '#dbd3a0',
        ['ice', 'snow'],
        '#f2f7f9',
        'farmland',
        '#a3894e',
        'rock',
        '#7d7d7d',
        '#7cb342',
      ],
    },
  });

  // 6. Water bodies & waterways placed right ABOVE Liberty's built-in water layer
  // (tunnel_* precedes water in Liberty, so using waterBeforeId prevents water from being hidden)
  ensureLayer(
    {
      id: 'cubro-ground-water-color',
      type: 'fill',
      source: sourceId,
      'source-layer': 'water',
      paint: {
        'fill-color': '#2f63e0',
      },
    },
    waterBeforeId,
  );
  ensureLayer(
    {
      id: 'cubro-ground-waterway-line',
      type: 'line',
      source: sourceId,
      'source-layer': 'waterway',
      layout: {
        'line-join': 'round',
        'line-cap': 'round',
      },
      paint: {
        'line-color': '#2f63e0',
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2, 16, 8, 18, 16],
      },
    },
    waterBeforeId,
  );

  // 7. Near-invisible queryable building footprint source for cubro-voxel-buildings
  ensureLayer(
    {
      id: BUILDING_QUERY_LAYER_ID,
      type: 'fill',
      source: sourceId,
      'source-layer': 'building',
      paint: {
        'fill-color': '#000000',
        'fill-opacity': 0.001,
      },
    },
    findVoxelGroundAnchorLayerId(map),
  );

  // 8. Near-invisible queryable road line source for optional Minecraft block roads
  ensureLayer(
    {
      id: ROAD_QUERY_LAYER_ID,
      type: 'line',
      source: sourceId,
      'source-layer': 'transportation',
      paint: {
        'line-color': '#000000',
        'line-opacity': 0.001,
        'line-width': 4,
      },
    },
    findVoxelGroundAnchorLayerId(map),
  );
}
