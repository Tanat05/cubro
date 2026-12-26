import type { Map as MapLibreMap } from 'maplibre-gl';

export const PIXEL_POI_LAYER_ID = 'cubro-pixel-poi';

const ICON_IDS = {
  restaurant: 'cubro-poi-restaurant',
  cafe: 'cubro-poi-cafe',
  bakery: 'cubro-poi-bakery',
  shop: 'cubro-poi-shop',
  park: 'cubro-poi-park',
  hotel: 'cubro-poi-hotel',
} as const;

type Palette = Record<string, string>;

function renderPixelSprite(rows: readonly string[], palette: Palette, scale = 2): ImageData {
  const h = rows.length;
  const w = rows[0]?.length ?? 16;
  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  for (let y = 0; y < h; y++) {
    const row = rows[y];
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      const color = palette[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

// 16×16 Minecraft-style pixel-art icons
const RESTAURANT_ROWS = [
  '................',
  '................',
  '.....kkkkkk.....',
  '...kkwwwwwwkk...',
  '..kwrrrrrrrrwk..',
  '.kwrRRbbbbRRrwk.',
  '.kwrRbBBBBbRrwk.',
  '.kwrRbbbbbbRrwk.',
  '.kwrRRssssRRrwk.',
  '..kwwRRRRRRwwk..',
  '...kkwwwwwwkk...',
  '....kggggggk....',
  '.....kkkkkk.....',
  '................',
  '................',
  '................',
];
const RESTAURANT_PALETTE: Palette = {
  k: '#1a1a1a',
  w: '#f8fafc',
  g: '#cbd5e1',
  r: '#d97706',
  R: '#92400e',
  b: '#b91c1c',
  B: '#fca5a5',
  s: '#65a30d',
};

const CAFE_ROWS = [
  '................',
  '.....k..k..k....',
  '......k..k......',
  '.....k..k..k....',
  '...kkkkkkkkkk...',
  '..kwwwwwwwwwwk..',
  '..kwddddddddwkk.',
  '..kwDDDDDDDDwkwk',
  '..kwwwwwwwwwwkwk',
  '..kwggggggggwkk.',
  '...kwggggggwk...',
  '..kkwwwwwwwwkk..',
  '.kggggggggggggk.',
  '..kkkkkkkkkkkk..',
  '................',
  '................',
];
const CAFE_PALETTE: Palette = {
  k: '#1a1a1a',
  w: '#f8fafc',
  g: '#cbd5e1',
  d: '#78350f',
  D: '#451a03',
};

const BAKERY_ROWS = [
  '................',
  '................',
  '......kkkk......',
  '....kkYYYYkk....',
  '...kYYyYYyYYk...',
  '..kYYyYYYYyYYk..',
  '.kYYoYYyYYyYoYk.',
  '.kYoOYYYYYYOoYk.',
  '.kYoOoOOOOoOoYk.',
  '.kkooooooooookk.',
  '..kkkkkkkkkkkk..',
  '................',
  '................',
  '................',
  '................',
  '................',
];
const BAKERY_PALETTE: Palette = {
  k: '#1a1a1a',
  Y: '#fcd34d',
  y: '#f59e0b',
  o: '#b45309',
  O: '#d97706',
};

const SHOP_ROWS = [
  '................',
  '..kkkkkkkkkkkk..',
  '.krrwwrrwwrrwwk.',
  'krrrwwrrwwrrwwrk',
  'kRRwwRRwwRRwwRRk',
  '.kkkkkkkkkkkkkk.',
  '..kwbbbbbbbbwk..',
  '..kwbssssssbwk..',
  '..kwbYYYYYYbwk..',
  '..kwbbbbbbbbwk..',
  '..kwwwwwwwwwwk..',
  '..kwbbbbbbbbwk..',
  '..kkkkkkkkkkkk..',
  '................',
  '................',
  '................',
];
const SHOP_PALETTE: Palette = {
  k: '#1a1a1a',
  r: '#ef4444',
  R: '#b91c1c',
  w: '#f8fafc',
  b: '#92400e',
  s: '#65a30d',
  Y: '#facc15',
};

const PARK_ROWS = [
  '................',
  '......kkkk......',
  '....kkGGGGkk....',
  '...kGGgGGgGGk...',
  '..kGGgGGGGgGGk..',
  '..kGGGGgGGGGGk..',
  '..kGgGGGGGGgGk..',
  '...kGGgGGgGGk...',
  '....kkGGGGkk....',
  '......kbbk......',
  '......kBBk......',
  '......kbbk......',
  '......kBBk......',
  '.....kbbbbk.....',
  '......kkkk......',
  '................',
];
const PARK_PALETTE: Palette = {
  k: '#1a1a1a',
  G: '#22c55e',
  g: '#15803d',
  b: '#92400e',
  B: '#78350f',
};

const HOTEL_ROWS = [
  '................',
  '................',
  '.kk.............',
  '.kbk..kkkkkk....',
  '.kbkkwwwwwwwwk..',
  '.kbkwwrrrrrrrwk.',
  '.kbkwwrRRRRRrwk.',
  '.kbkrrrrrrrrrrk.',
  '.kbbbbbbbbbbbbk.',
  '.kbkkkkkkkkkkbk.',
  '.kk..........kk.',
  '................',
  '................',
  '................',
  '................',
  '................',
];
const HOTEL_PALETTE: Palette = {
  k: '#1a1a1a',
  b: '#92400e',
  w: '#f8fafc',
  r: '#ef4444',
  R: '#b91c1c',
};

function ensureIcon(
  map: MapLibreMap,
  id: string,
  rows: readonly string[],
  palette: Palette,
): void {
  if (map.hasImage(id)) return;
  const imgData = renderPixelSprite(rows, palette, 2);
  map.addImage(id, imgData, { pixelRatio: 2 });
}

function detectVectorSourceId(map: MapLibreMap): string | null {
  const sources = map.getStyle()?.sources;
  if (!sources) return null;
  if ('openmaptiles' in sources) return 'openmaptiles';
  for (const [id, src] of Object.entries(sources)) {
    if (src.type === 'vector') return id;
  }
  return null;
}

/**
 * Registers crisp 16×16 Minecraft-style pixel-art POI icons and adds the
 * `cubro-pixel-poi` symbol layer (restaurants, cafes, bakeries, shops, parks, hotels).
 */
export function applyPixelPoiLayer(map: MapLibreMap, visible: boolean): void {
  ensureIcon(map, ICON_IDS.restaurant, RESTAURANT_ROWS, RESTAURANT_PALETTE);
  ensureIcon(map, ICON_IDS.cafe, CAFE_ROWS, CAFE_PALETTE);
  ensureIcon(map, ICON_IDS.bakery, BAKERY_ROWS, BAKERY_PALETTE);
  ensureIcon(map, ICON_IDS.shop, SHOP_ROWS, SHOP_PALETTE);
  ensureIcon(map, ICON_IDS.park, PARK_ROWS, PARK_PALETTE);
  ensureIcon(map, ICON_IDS.hotel, HOTEL_ROWS, HOTEL_PALETTE);

  if (map.getLayer(PIXEL_POI_LAYER_ID)) {
    map.setLayoutProperty(PIXEL_POI_LAYER_ID, 'visibility', visible ? 'visible' : 'none');
    return;
  }

  const sourceId = detectVectorSourceId(map);
  if (!sourceId) return;

  map.addLayer({
    id: PIXEL_POI_LAYER_ID,
    type: 'symbol',
    source: sourceId,
    'source-layer': 'poi',
    minzoom: 14,
    filter: [
      'any',
      ['in', ['get', 'subclass'], ['literal', ['restaurant', 'fast_food', 'food_court', 'bar', 'pub', 'cafe', 'bakery', 'supermarket', 'convenience', 'park', 'garden', 'hotel', 'motel', 'hostel', 'guest_house']]],
      ['in', ['get', 'class'], ['literal', ['restaurant', 'fast_food', 'cafe', 'bakery', 'shop', 'park', 'lodging']]],
    ],
    layout: {
      visibility: visible ? 'visible' : 'none',
      'icon-image': [
        'case',
        ['in', ['get', 'subclass'], ['literal', ['cafe']]], ICON_IDS.cafe,
        ['in', ['get', 'subclass'], ['literal', ['bakery']]], ICON_IDS.bakery,
        ['in', ['get', 'subclass'], ['literal', ['restaurant', 'fast_food', 'food_court', 'bar', 'pub']]], ICON_IDS.restaurant,
        ['in', ['get', 'subclass'], ['literal', ['park', 'garden']]], ICON_IDS.park,
        ['in', ['get', 'subclass'], ['literal', ['hotel', 'motel', 'hostel', 'guest_house']]], ICON_IDS.hotel,
        ['in', ['get', 'class'], ['literal', ['cafe']]], ICON_IDS.cafe,
        ['in', ['get', 'class'], ['literal', ['bakery']]], ICON_IDS.bakery,
        ['in', ['get', 'class'], ['literal', ['restaurant', 'fast_food']]], ICON_IDS.restaurant,
        ['in', ['get', 'class'], ['literal', ['park']]], ICON_IDS.park,
        ['in', ['get', 'class'], ['literal', ['lodging']]], ICON_IDS.hotel,
        ICON_IDS.shop,
      ],
      'icon-size': 1.25,
      'icon-allow-overlap': false,
      'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
      'text-offset': [0, 1.35],
      'text-anchor': 'top',
      'text-max-width': 9,
      'text-optional': true,
    },
    paint: {
      'text-color': '#ffffff',
      'text-halo-color': 'rgba(20, 24, 32, 0.92)',
      'text-halo-width': 1.6,
    },
  });
}
