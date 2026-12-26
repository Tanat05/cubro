import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';

export interface MapSettings {
  showPlaceLabels: boolean;
  showRoadLabels: boolean;
  showPoiLabels: boolean;
  showBuildings: boolean;
  waterDepth3D: boolean;
  blockRoads: boolean;
  terrainElevation: boolean;
  lowQualityMode: boolean;
}

export const DEFAULT_MAP_SETTINGS: MapSettings = {
  showPlaceLabels: true,
  showRoadLabels: true,
  showPoiLabels: true,
  showBuildings: true,
  waterDepth3D: true,
  blockRoads: false,
  terrainElevation: false,
  lowQualityMode: false,
};

const SETTINGS_STORAGE_KEY = 'cubro_settings_v2';

export function loadMapSettings(): MapSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MAP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<MapSettings>;
    return {
      showPlaceLabels:
        typeof parsed.showPlaceLabels === 'boolean'
          ? parsed.showPlaceLabels
          : DEFAULT_MAP_SETTINGS.showPlaceLabels,
      showRoadLabels:
        typeof parsed.showRoadLabels === 'boolean'
          ? parsed.showRoadLabels
          : DEFAULT_MAP_SETTINGS.showRoadLabels,
      showPoiLabels:
        typeof parsed.showPoiLabels === 'boolean'
          ? parsed.showPoiLabels
          : DEFAULT_MAP_SETTINGS.showPoiLabels,
      showBuildings:
        typeof parsed.showBuildings === 'boolean'
          ? parsed.showBuildings
          : DEFAULT_MAP_SETTINGS.showBuildings,
      waterDepth3D:
        typeof parsed.waterDepth3D === 'boolean'
          ? parsed.waterDepth3D
          : DEFAULT_MAP_SETTINGS.waterDepth3D,
      blockRoads:
        typeof parsed.blockRoads === 'boolean'
          ? parsed.blockRoads
          : DEFAULT_MAP_SETTINGS.blockRoads,
      terrainElevation:
        typeof parsed.terrainElevation === 'boolean'
          ? parsed.terrainElevation
          : DEFAULT_MAP_SETTINGS.terrainElevation,
      lowQualityMode:
        typeof parsed.lowQualityMode === 'boolean'
          ? parsed.lowQualityMode
          : DEFAULT_MAP_SETTINGS.lowQualityMode,
    };
  } catch {
    return { ...DEFAULT_MAP_SETTINGS };
  }
}

export function saveMapSettings(settings: MapSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export function applyMapVisibilitySettings(map: MapLibreMap, settings: MapSettings): void {
  const hasPixelPoi = Boolean(map.getLayer('cubro-pixel-poi'));
  if (hasPixelPoi) {
    map.setLayoutProperty(
      'cubro-pixel-poi',
      'visibility',
      settings.showPoiLabels ? 'visible' : 'none',
    );
  }

  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (
      layer.id.startsWith('cubro-ground-') ||
      layer.id.startsWith('cubro-voxel-') ||
      layer.id.startsWith('cubro-route-') ||
      layer.id === 'cubro-pixel-poi' ||
      layer.id === 'cubro-building-query' ||
      layer.id === 'cubro-road-query'
    ) {
      continue;
    }

    const srcLayer =
      'source-layer' in layer && typeof layer['source-layer'] === 'string'
        ? layer['source-layer']
        : '';
    const isSymbol = layer.type === 'symbol';

    let visible: boolean | null = null;

    if (
      srcLayer === 'transportation_name' ||
      (isSymbol && /(road.*label|highway.*name|shield|street.*name|bridge.*label)/i.test(layer.id))
    ) {
      visible = settings.showRoadLabels;
    } else if (srcLayer === 'poi' || (isSymbol && /poi/i.test(layer.id))) {
      // Hide built-in plain POI icons when custom Minecraft pixel-art POI layer is active
      visible = hasPixelPoi ? false : settings.showPoiLabels;
    } else if (srcLayer === 'building' || (!isSymbol && /building/i.test(layer.id))) {
      // Built-in smooth diagonal buildings are replaced by cubro-voxel-buildings
      visible = false;
    } else if (!isSymbol && srcLayer === 'transportation') {
      // Smooth Liberty roads hide when Minecraft block roads are enabled
      visible = !settings.blockRoads;
    } else if (
      srcLayer === 'place' ||
      srcLayer === 'water_name' ||
      (isSymbol && srcLayer === 'waterway') ||
      isSymbol
    ) {
      // Catch-all ensures river/waterway names, mountain peaks, parks, airports, etc. also toggle off
      visible = settings.showPlaceLabels;
    }

    if (visible !== null) {
      try {
        map.setLayoutProperty(layer.id, 'visibility', visible ? 'visible' : 'none');
      } catch {
        // Ignore layers that reject visibility updates
      }
    }
  }
}

export interface PlaceResult {
  id: string;
  name: string;
  address: string;
  lng: number;
  lat: number;
}

interface NominatimItem {
  place_id: number;
  display_name: string;
  name?: string;
  lon: string;
  lat: string;
}

export async function searchPlaces(query: string): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&accept-language=ko&q=${encodeURIComponent(
    trimmed,
  )}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error('SEARCH_FAILED');
  }
  const items = (await res.json()) as NominatimItem[];
  return items.map((item) => {
    const parts = item.display_name.split(',').map((s) => s.trim());
    const name = item.name && item.name.trim().length > 0 ? item.name.trim() : parts[0] || trimmed;
    const address = parts.slice(1, 5).join(' ') || item.display_name;
    return {
      id: String(item.place_id),
      name,
      address,
      lng: parseFloat(item.lon),
      lat: parseFloat(item.lat),
    };
  });
}

export type RouteMode = 'driving' | 'foot';

export interface RouteCoord {
  lng: number;
  lat: number;
  label?: string;
}

export interface RouteStep {
  maneuverType: string;
  modifier: string;
  roadName: string;
  distanceMeters: number;
  location: [number, number];
}

export interface RouteResult {
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoJSON.LineString;
  steps: RouteStep[];
}

interface OsrmResponse {
  code: string;
  routes?: Array<{
    distance: number;
    duration: number;
    geometry: GeoJSON.LineString;
    legs?: Array<{
      steps?: Array<{
        distance: number;
        name?: string;
        maneuver: {
          type: string;
          modifier?: string;
          location: [number, number];
        };
      }>;
    }>;
  }>;
}

const ROUTE_SOURCE_ID = 'cubro-route-source';
const ROUTE_CASING_LAYER_ID = 'cubro-route-casing';
const ROUTE_LINE_LAYER_ID = 'cubro-route-line';

export function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLng = (b[0] - a[0]) * toRad;
  const lat1 = a[1] * toRad;
  const lat2 = b[1] * toRad;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export async function fetchRoute(
  from: RouteCoord,
  to: RouteCoord,
  mode: RouteMode,
): Promise<RouteResult> {
  const url = `https://router.project-osrm.org/route/v1/${mode}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error('ROUTE_FAILED');
  }
  const data = (await res.json()) as OsrmResponse;
  const first = data.routes?.[0];
  if (data.code !== 'Ok' || !first) {
    throw new Error('ROUTE_NOT_FOUND');
  }
  const steps: RouteStep[] = [];
  for (const leg of first.legs ?? []) {
    for (const s of leg.steps ?? []) {
      steps.push({
        maneuverType: s.maneuver.type,
        modifier: s.maneuver.modifier ?? '',
        roadName: (s.name ?? '').trim(),
        distanceMeters: s.distance,
        location: s.maneuver.location,
      });
    }
  }
  return {
    distanceMeters: first.distance,
    durationSeconds: first.duration,
    geometry: first.geometry,
    steps,
  };
}

function emptyFeatureCollection(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

function ensureRouteLayers(map: MapLibreMap): void {
  if (!map.getSource(ROUTE_SOURCE_ID)) {
    map.addSource(ROUTE_SOURCE_ID, {
      type: 'geojson',
      data: emptyFeatureCollection(),
    });
  }

  // Place route line underneath symbol labels so street/place names stay readable
  const firstSymbolId = map
    .getStyle()
    ?.layers?.find((l) => l.type === 'symbol')?.id;

  if (!map.getLayer(ROUTE_CASING_LAYER_ID)) {
    map.addLayer(
      {
        id: ROUTE_CASING_LAYER_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#ffffff',
          'line-width': 9,
          'line-opacity': 0.95,
        },
      },
      firstSymbolId,
    );
  }

  if (!map.getLayer(ROUTE_LINE_LAYER_ID)) {
    map.addLayer(
      {
        id: ROUTE_LINE_LAYER_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#03c75a',
          'line-width': 5.5,
        },
      },
      firstSymbolId,
    );
  }
}

export function renderRouteOnMap(map: MapLibreMap, geometry: GeoJSON.LineString): void {
  ensureRouteLayers(map);
  const src = map.getSource(ROUTE_SOURCE_ID) as GeoJSONSource | undefined;
  if (!src) return;
  src.setData({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry,
      },
    ],
  });
}

export function clearRouteOnMap(map: MapLibreMap): void {
  const src = map.getSource(ROUTE_SOURCE_ID) as GeoJSONSource | undefined;
  if (!src) return;
  src.setData(emptyFeatureCollection());
}

export function setRouteVisibility(map: MapLibreMap, visible: boolean): void {
  const vis = visible ? 'visible' : 'none';
  if (map.getLayer(ROUTE_CASING_LAYER_ID)) {
    map.setLayoutProperty(ROUTE_CASING_LAYER_ID, 'visibility', vis);
  }
  if (map.getLayer(ROUTE_LINE_LAYER_ID)) {
    map.setLayoutProperty(ROUTE_LINE_LAYER_ID, 'visibility', vis);
  }
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

export function formatDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  }
  return `${mins}분`;
}
