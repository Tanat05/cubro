import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import maplibregl, { Map as MapLibreMap, Marker } from 'maplibre-gl';
import {
  BLOCK_KEYS,
  clearSavedTexturePack,
  getDefaultBlockTextureUrl,
  loadTexturePackFromArchive,
  restoreSavedTexturePack,
  saveTexturePackArchive,
  type LoadedTexturePack,
} from './textures/texturePackStore';
import {
  applyGroundBlockLayers,
  findVoxelBuildingAnchorLayerId,
  findVoxelGroundAnchorLayerId,
} from './map/groundTextures';
import {
  createVoxelGroundLayer,
  VOXEL_GROUND_LAYER_ID,
  WORLD_BLOCKS,
  type VoxelGroundController,
} from './map/voxelGroundLayer';
import {
  createVoxelBuildingLayer,
  VOXEL_BUILDING_LAYER_ID,
  type VoxelBuildingController,
} from './map/voxelBuildingLayer';
import {
  applyMapVisibilitySettings,
  clearRouteOnMap,
  fetchRoute,
  formatDistance,
  formatDuration,
  loadMapSettings,
  renderRouteOnMap,
  saveMapSettings,
  searchPlaces,
  setRouteVisibility,
  type MapSettings,
  type PlaceResult,
  type RouteCoord,
  type RouteMode,
  type RouteResult,
} from './map/mapFeatures';
import {
  computeElevationOffsetPx,
  sampleElevationAtLngLat,
} from './map/terrainElevation';

const SEOUL_CENTER: [number, number] = [126.978, 37.5665];
const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_PITCH = 45;

type BottomPanel = 'search' | 'route' | 'settings' | null;

function createMinecraftMapPointerElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'user-location-marker';
  el.innerHTML = `<svg viewBox="0 0 8 7" width="24" height="21" shape-rendering="crispEdges" aria-hidden="true">
    <rect x="3" y="0" width="2" height="1" fill="#000000" />
    <rect x="2" y="1" width="1" height="1" fill="#000000" />
    <rect x="3" y="1" width="1" height="1" fill="#FFFFFF" />
    <rect x="4" y="1" width="1" height="1" fill="#E2E2E2" />
    <rect x="5" y="1" width="1" height="1" fill="#000000" />
    <rect x="1" y="2" width="1" height="1" fill="#000000" />
    <rect x="2" y="2" width="2" height="1" fill="#FFFFFF" />
    <rect x="4" y="2" width="2" height="1" fill="#E2E2E2" />
    <rect x="6" y="2" width="1" height="1" fill="#000000" />
    <rect x="0" y="3" width="1" height="2" fill="#000000" />
    <rect x="1" y="3" width="3" height="2" fill="#FFFFFF" />
    <rect x="4" y="3" width="3" height="2" fill="#E2E2E2" />
    <rect x="7" y="3" width="1" height="2" fill="#000000" />
    <rect x="0" y="5" width="1" height="1" fill="#000000" />
    <rect x="1" y="5" width="2" height="1" fill="#FFFFFF" />
    <rect x="3" y="5" width="2" height="1" fill="#000000" />
    <rect x="5" y="5" width="2" height="1" fill="#E2E2E2" />
    <rect x="7" y="5" width="1" height="1" fill="#000000" />
    <rect x="0" y="6" width="3" height="1" fill="#000000" />
    <rect x="5" y="6" width="3" height="1" fill="#000000" />
  </svg>`;
  return el;
}

export default function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const voxelControllerRef = useRef<VoxelGroundController | null>(null);
  const voxelBuildingRef = useRef<VoxelBuildingController | null>(null);
  const styleLoadedRef = useRef(false);
  const userMarkerRef = useRef<Marker | null>(null);
  const searchMarkerRef = useRef<Marker | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastUserCoordsRef = useRef<[number, number] | null>(null);
  const searchCoordsRef = useRef<[number, number] | null>(null);
  const userHeadingRef = useRef<number>(0);
  const orientationListenerRef = useRef<((e: DeviceOrientationEvent) => void) | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [is3D, setIs3D] = useState(true);
  const is3DRef = useRef(true);
  is3DRef.current = is3D;
  const [bearing, setBearing] = useState(0);
  const [trackingLocation, setTrackingLocation] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [packModalOpen, setPackModalOpen] = useState(false);
  const [customPack, setCustomPack] = useState<LoadedTexturePack | null>(null);
  const customPackRef = useRef<LoadedTexturePack | null>(null);
  customPackRef.current = customPack;
  const [packLoading, setPackLoading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Bottom control bar & settings
  const [activePanel, setActivePanel] = useState<BottomPanel>(null);
  const [settings, setSettings] = useState<MapSettings>(() => loadMapSettings());
  const settingsRef = useRef<MapSettings>(settings);
  settingsRef.current = settings;

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchSubmitted, setSearchSubmitted] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<PlaceResult | null>(null);

  // Route state
  const [routeFromText, setRouteFromText] = useState('');
  const [routeToText, setRouteToText] = useState('');
  const [routeFromCoord, setRouteFromCoord] = useState<RouteCoord | null>(null);
  const [routeToCoord, setRouteToCoord] = useState<RouteCoord | null>(null);
  const [routeMode, setRouteMode] = useState<RouteMode>('driving');
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);

  const syncMarkerElevations = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const zoom = map.getZoom();
    const pitch = map.getPitch();
    const elevActive = settingsRef.current.terrainElevation && is3DRef.current && zoom >= 13.5;

    const applyOffset = (marker: Marker | null, coords: [number, number] | null) => {
      if (!marker || !coords) return;
      if (!elevActive) {
        marker.setOffset([0, 0]);
        return;
      }
      const elev = sampleElevationAtLngLat(coords[0], coords[1], WORLD_BLOCKS, zoom);
      const bank = settingsRef.current.waterDepth3D ? 1 : 0;
      const dy = computeElevationOffsetPx(zoom, pitch, elev + bank, WORLD_BLOCKS);
      marker.setOffset([0, dy]);
    };

    applyOffset(userMarkerRef.current, lastUserCoordsRef.current);
    applyOffset(searchMarkerRef.current, searchCoordsRef.current);

    // Hide flat 2D route line when 3D elevated route ribbon is active
    if (styleLoadedRef.current) {
      setRouteVisibility(map, !elevActive);
    }
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    let cancelled = false;
    restoreSavedTexturePack().then((pack) => {
      if (!cancelled && pack) {
        setCustomPack(pack);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (packModalOpen) {
          setPackModalOpen(false);
        } else if (activePanel) {
          setActivePanel(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [packModalOpen, activePanel]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE_URL,
      center: SEOUL_CENTER,
      zoom: 15.5,
      pitch: DEFAULT_PITCH,
      bearing: 0,
      maxPitch: 70,
      attributionControl: { compact: true },
    });

    map.on('style.load', () => {
      styleLoadedRef.current = true;
      applyGroundBlockLayers(map);
      applyMapVisibilitySettings(map, settingsRef.current);

      voxelControllerRef.current?.destroy();
      const controller = createVoxelGroundLayer(map);
      controller.setWaterDepthEnabled(settingsRef.current.waterDepth3D && is3DRef.current);
      controller.setBlockRoadsEnabled(settingsRef.current.blockRoads);
      controller.setFlat2D(!is3DRef.current);
      controller.setTerrainElevationEnabled(settingsRef.current.terrainElevation && is3DRef.current);
      voxelControllerRef.current = controller;

      if (!map.getLayer(VOXEL_GROUND_LAYER_ID)) {
        map.addLayer(controller.layer, findVoxelGroundAnchorLayerId(map));
      }
      void controller.updateAtlas(customPackRef.current);

      voxelBuildingRef.current?.destroy();
      const buildingController = createVoxelBuildingLayer(map);
      buildingController.setVisible(settingsRef.current.showBuildings);
      buildingController.setFlat2D(!is3DRef.current);
      buildingController.setWaterDepthEnabled(settingsRef.current.waterDepth3D && is3DRef.current);
      buildingController.setTerrainElevationEnabled(settingsRef.current.terrainElevation && is3DRef.current);
      voxelBuildingRef.current = buildingController;

      if (!map.getLayer(VOXEL_BUILDING_LAYER_ID)) {
        map.addLayer(buildingController.layer, findVoxelBuildingAnchorLayerId(map));
      }
      void buildingController.updateAtlas(customPackRef.current);
      map.triggerRepaint();
    });

    map.on('rotate', () => {
      setBearing(map.getBearing());
    });

    map.on('pitch', () => {
      setIs3D(map.getPitch() > 5);
      syncMarkerElevations();
    });
    map.on('move', syncMarkerElevations);
    map.on('zoom', syncMarkerElevations);

    mapRef.current = map;

    return () => {
      map.off('move', syncMarkerElevations);
      map.off('zoom', syncMarkerElevations);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (orientationListenerRef.current) {
        window.removeEventListener('deviceorientationabsolute', orientationListenerRef.current);
        window.removeEventListener('deviceorientation', orientationListenerRef.current);
        orientationListenerRef.current = null;
      }
      styleLoadedRef.current = false;
      voxelBuildingRef.current?.destroy();
      voxelBuildingRef.current = null;
      voxelControllerRef.current?.destroy();
      voxelControllerRef.current = null;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      searchMarkerRef.current?.remove();
      searchMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [syncMarkerElevations]);

  // Hot-swap voxel ground & building atlases immediately when user loads or resets a .jar / .zip pack
  useEffect(() => {
    const map = mapRef.current;
    const groundCtrl = voxelControllerRef.current;
    const buildingCtrl = voxelBuildingRef.current;
    if (!map || !styleLoadedRef.current) return;
    let cancelled = false;
    void Promise.all([
      groundCtrl?.updateAtlas(customPack) ?? Promise.resolve(),
      buildingCtrl?.updateAtlas(customPack) ?? Promise.resolve(),
    ]).then(() => {
      if (!cancelled && mapRef.current === map) {
        map.triggerRepaint();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [customPack]);

  // Apply and persist map settings live (also synced with 2D/3D camera mode)
  useEffect(() => {
    saveMapSettings(settings);
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;
    applyMapVisibilitySettings(map, settings);
    const depthActive = settings.waterDepth3D && is3D;
    const elevActive = settings.terrainElevation && is3D;
    voxelControllerRef.current?.setWaterDepthEnabled(depthActive);
    voxelControllerRef.current?.setBlockRoadsEnabled(settings.blockRoads);
    voxelControllerRef.current?.setFlat2D(!is3D);
    voxelControllerRef.current?.setTerrainElevationEnabled(elevActive);
    voxelBuildingRef.current?.setVisible(settings.showBuildings);
    voxelBuildingRef.current?.setFlat2D(!is3D);
    voxelBuildingRef.current?.setWaterDepthEnabled(depthActive);
    voxelBuildingRef.current?.setTerrainElevationEnabled(elevActive);
    syncMarkerElevations();
  }, [is3D, settings, syncMarkerElevations]);

  const toggleSetting = useCallback((key: keyof MapSettings) => {
    setSettings((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleLoadPackFile = useCallback(
    async (file: File) => {
      setPackLoading(true);
      try {
        const loaded = await loadTexturePackFromArchive(file);
        setCustomPack(loaded);
        await saveTexturePackArchive(file);
        showToast(`${loaded.name} 적용 완료 (${loaded.matchedCount}/${loaded.totalKeys}종)`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'NO_MINECRAFT_TEXTURES') {
          showToast('파일 안에서 마인크래프트 블록 텍스처를 찾지 못했어요');
        } else {
          showToast('텍스처 파일을 읽지 못했어요. .jar 또는 .zip 파일인지 확인해 주세요');
        }
      } finally {
        setPackLoading(false);
      }
    },
    [showToast],
  );

  const handleResetPack = useCallback(async () => {
    setCustomPack(null);
    await clearSavedTexturePack();
    showToast('기본 텍스처로 복원했어요');
  }, [showToast]);

  const handleZoomIn = () => {
    mapRef.current?.zoomIn({ duration: 220 });
  };

  const handleZoomOut = () => {
    mapRef.current?.zoomOut({ duration: 220 });
  };

  const handleResetNorth = () => {
    mapRef.current?.easeTo({ bearing: 0, duration: 320 });
  };

  const handleToggle3D = () => {
    const map = mapRef.current;
    const next = !is3D;
    setIs3D(next);
    if (!map) return;
    map.stop();
    map.easeTo({
      pitch: next ? DEFAULT_PITCH : 0,
      bearing: next ? map.getBearing() : 0,
      duration: 420,
      essential: true,
    });
  };

  const handleLocateMe = () => {
    const map = mapRef.current;
    if (!('geolocation' in navigator)) {
      showToast('이 브라우저에서는 위치 기능을 지원하지 않아요');
      return;
    }

    // Already tracking: smoothly re-center on latest live coordinate
    if (watchIdRef.current !== null && lastUserCoordsRef.current && map) {
      map.flyTo({
        center: lastUserCoordsRef.current,
        zoom: Math.max(map.getZoom(), 16),
        pitch: is3DRef.current ? DEFAULT_PITCH : 0,
        duration: 700,
        essential: true,
      });
      return;
    }

    // Attach compass orientation listener (iOS Safari requires user-gesture permission)
    if (!orientationListenerRef.current && typeof window !== 'undefined') {
      const attachOrientation = () => {
        const onOrientation = (e: DeviceOrientationEvent) => {
          const withWebkit = e as DeviceOrientationEvent & { webkitCompassHeading?: number };
          let heading: number | null = null;
          if (
            typeof withWebkit.webkitCompassHeading === 'number' &&
            Number.isFinite(withWebkit.webkitCompassHeading)
          ) {
            heading = withWebkit.webkitCompassHeading;
          } else if (typeof e.alpha === 'number' && Number.isFinite(e.alpha)) {
            heading = (360 - e.alpha) % 360;
          }
          if (heading !== null) {
            userHeadingRef.current = heading;
            userMarkerRef.current?.setRotation(heading);
          }
        };
        orientationListenerRef.current = onOrientation;
        window.addEventListener('deviceorientationabsolute', onOrientation);
        window.addEventListener('deviceorientation', onOrientation);
      };

      const devOrient = (
        typeof DeviceOrientationEvent !== 'undefined'
          ? (DeviceOrientationEvent as unknown as {
              requestPermission?: () => Promise<'granted' | 'denied'>;
            })
          : null
      );
      if (devOrient && typeof devOrient.requestPermission === 'function') {
        devOrient
          .requestPermission()
          .then((res) => {
            if (res === 'granted') attachOrientation();
          })
          .catch(() => {
            // Compass permission denied or unavailable; GPS heading still works
          });
      } else {
        attachOrientation();
      }
    }

    let isFirstFix = true;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        lastUserCoordsRef.current = coords;
        const currentMap = mapRef.current;
        if (!currentMap) return;

        if (!userMarkerRef.current) {
          userMarkerRef.current = new maplibregl.Marker({
            element: createMinecraftMapPointerElement(),
            rotationAlignment: 'map',
            pitchAlignment: 'map',
          })
            .setLngLat(coords)
            .setRotation(userHeadingRef.current)
            .addTo(currentMap);
        } else {
          userMarkerRef.current.setLngLat(coords);
        }
        syncMarkerElevations();

        if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
          userHeadingRef.current = pos.coords.heading;
          userMarkerRef.current.setRotation(pos.coords.heading);
        }

        setTrackingLocation(true);

        if (isFirstFix) {
          isFirstFix = false;
          currentMap.flyTo({
            center: coords,
            zoom: Math.max(currentMap.getZoom(), 16),
            pitch: is3DRef.current ? DEFAULT_PITCH : 0,
            duration: 900,
            essential: true,
          });
          showToast('실시간 위치·방향 추적을 시작했어요');
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
          setTrackingLocation(false);
          showToast('현재 위치를 쓰려면 위치 권한이 필요해요');
        } else {
          showToast('위치를 확인하지 못했어요. 잠시 후 다시 시도해 주세요');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 3000 },
    );
  };

  const handleSearchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearchLoading(true);
    setSearchSubmitted(true);
    try {
      const results = await searchPlaces(q);
      setSearchResults(results);
      if (results.length === 0) {
        showToast('검색 결과가 없어요');
      }
    } catch {
      showToast('장소 검색에 실패했어요. 잠시 후 다시 시도해 주세요');
    } finally {
      setSearchLoading(false);
    }
  };

  const handleSelectPlace = (place: PlaceResult) => {
    setSelectedPlace(place);
    const map = mapRef.current;
    if (!map) return;

    searchCoordsRef.current = [place.lng, place.lat];
    if (!searchMarkerRef.current) {
      searchMarkerRef.current = new maplibregl.Marker({ color: '#03c75a' })
        .setLngLat([place.lng, place.lat])
        .addTo(map);
    } else {
      searchMarkerRef.current.setLngLat([place.lng, place.lat]);
    }
    syncMarkerElevations();

    map.flyTo({
      center: [place.lng, place.lat],
      zoom: 16.5,
      pitch: is3D ? DEFAULT_PITCH : 0,
      duration: 850,
      essential: true,
    });
  };

  const handleRouteHereFromSearch = () => {
    if (!selectedPlace) return;
    setRouteToText(selectedPlace.name);
    setRouteToCoord({
      lng: selectedPlace.lng,
      lat: selectedPlace.lat,
      label: selectedPlace.name,
    });
    setActivePanel('route');
  };

  const handleUseMyLocationForStart = () => {
    if (!('geolocation' in navigator)) {
      showToast('이 브라우저에서는 위치 기능을 지원하지 않아요');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setRouteFromCoord({
          lng: pos.coords.longitude,
          lat: pos.coords.latitude,
          label: '내 위치',
        });
        setRouteFromText('내 위치');
        showToast('출발지를 내 위치로 설정했어요');
      },
      () => {
        showToast('현재 위치를 가져오지 못했어요');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  };

  const handleSwapRoute = () => {
    setRouteFromText(routeToText);
    setRouteToText(routeFromText);
    setRouteFromCoord(routeToCoord);
    setRouteToCoord(routeFromCoord);
  };

  const handleFindRoute = async (e: FormEvent) => {
    e.preventDefault();
    const map = mapRef.current;
    if (!map) return;

    const fromLabel = routeFromText.trim();
    const toLabel = routeToText.trim();
    if (!fromLabel || !toLabel) {
      showToast('출발지와 도착지를 모두 입력해 주세요');
      return;
    }

    setRouteLoading(true);
    try {
      let from = routeFromCoord && routeFromCoord.label === fromLabel ? routeFromCoord : null;
      let to = routeToCoord && routeToCoord.label === toLabel ? routeToCoord : null;

      if (!from) {
        const res = await searchPlaces(fromLabel);
        if (res.length === 0) {
          showToast('출발지를 찾지 못했어요');
          return;
        }
        from = { lng: res[0].lng, lat: res[0].lat, label: res[0].name };
        setRouteFromCoord(from);
        setRouteFromText(res[0].name);
      }

      if (!to) {
        const res = await searchPlaces(toLabel);
        if (res.length === 0) {
          showToast('도착지를 찾지 못했어요');
          return;
        }
        to = { lng: res[0].lng, lat: res[0].lat, label: res[0].name };
        setRouteToCoord(to);
        setRouteToText(res[0].name);
      }

      const route = await fetchRoute(from, to, routeMode);
      setRouteResult(route);
      renderRouteOnMap(map, route.geometry);
      voxelControllerRef.current?.setRouteCoords(
        route.geometry.coordinates as [number, number][],
      );
      syncMarkerElevations();

      const coords = route.geometry.coordinates;
      if (coords.length > 0) {
        const bounds = new maplibregl.LngLatBounds(
          coords[0] as [number, number],
          coords[0] as [number, number],
        );
        for (const c of coords) {
          bounds.extend(c as [number, number]);
        }
        map.fitBounds(bounds, {
          padding: { top: 80, bottom: 260, left: 48, right: 64 },
          duration: 750,
          maxZoom: 16.5,
        });
      }
      showToast(`${formatDuration(route.durationSeconds)} · ${formatDistance(route.distanceMeters)}`);
    } catch {
      showToast('경로를 찾지 못했어요. 잠시 후 다시 시도해 주세요');
    } finally {
      setRouteLoading(false);
    }
  };

  const handleClearRoute = () => {
    setRouteResult(null);
    if (mapRef.current) {
      clearRouteOnMap(mapRef.current);
    }
    voxelControllerRef.current?.setRouteCoords(null);
    showToast('경로를 지웠어요');
  };

  const togglePanel = (panel: Exclude<BottomPanel, null>) => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  };

  return (
    <main className="app-shell">
      <div ref={containerRef} className="map-canvas" aria-label="큐브로 지도" />

      {/* Minimal Top-Left Brand Pill */}
      <header className="brand-pill">
        <img src="./logo.png" alt="큐브로" className="brand-logo" />
        <div className="brand-meta">
          <span className="brand-name">큐브로</span>
          <span className="brand-version">v{__APP_VERSION__}</span>
        </div>
      </header>

      {/* Minimal Right-Side Map Controls */}
      <aside className="map-controls" aria-label="지도 컨트롤">
        <button
          id="btn-reset-north"
          type="button"
          className="ctrl-btn solo"
          onClick={handleResetNorth}
          title="북쪽 정렬"
          aria-label="북쪽 정렬"
        >
          <svg
            className="compass-arrow"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            aria-hidden="true"
            style={{ transform: `rotate(${-bearing}deg)` }}
          >
            <polygon points="12,3 15.5,12 12,10.5 8.5,12" fill="#EF4444" />
            <polygon points="12,21 15.5,12 12,13.5 8.5,12" fill="#9CA3AF" />
          </svg>
        </button>

        <div className="control-group">
          <button
            id="btn-zoom-in"
            type="button"
            className="ctrl-btn"
            onClick={handleZoomIn}
            title="확대"
            aria-label="확대"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          <div className="control-divider" aria-hidden="true" />
          <button
            id="btn-zoom-out"
            type="button"
            className="ctrl-btn"
            onClick={handleZoomOut}
            title="축소"
            aria-label="축소"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M5 12h14" />
            </svg>
          </button>
        </div>

        <button
          id="btn-toggle-3d"
          type="button"
          className={`ctrl-btn solo ${is3D ? 'active' : ''}`}
          onClick={handleToggle3D}
          title={is3D ? '2D 지도로 보기' : '3D 지도로 보기'}
          aria-label={is3D ? '2D 지도로 보기' : '3D 지도로 보기'}
        >
          {is3D ? '3D' : '2D'}
        </button>

        <button
          id="btn-locate-me"
          type="button"
          className={`ctrl-btn solo ${trackingLocation ? 'active' : ''}`}
          onClick={handleLocateMe}
          title={trackingLocation ? '내 위치 추적 중' : '내 위치'}
          aria-label={trackingLocation ? '내 위치 추적 중' : '내 위치'}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="7" />
            <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
          </svg>
        </button>

        <button
          id="btn-texture-pack"
          type="button"
          className="ctrl-btn solo ctrl-pack-btn"
          onClick={() => setPackModalOpen(true)}
          title="텍스처 팩"
          aria-label="텍스처 팩"
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
            <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
          </svg>
          {customPack && <span className="ctrl-active-dot" aria-hidden="true" />}
        </button>
      </aside>

      {/* Slide-up Bottom Sheet Panels */}
      {activePanel === 'search' && (
        <section className="bottom-sheet" aria-label="위치 검색">
          <header className="sheet-header">
            <h2 className="sheet-title">위치 검색</h2>
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => setActivePanel(null)}
            >
              닫기
            </button>
          </header>
          <div className="sheet-body">
            <form className="sheet-search-form" onSubmit={(e) => void handleSearchSubmit(e)}>
              <input
                id="input-search-place"
                type="text"
                className="sheet-input"
                placeholder="장소, 주소, 역 이름을 검색해 보세요"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                autoFocus
              />
              <button
                id="btn-search-submit"
                type="submit"
                className="btn-primary"
                disabled={searchLoading}
              >
                {searchLoading ? '검색 중' : '검색'}
              </button>
            </form>

            {selectedPlace && (
              <div className="selected-place-card">
                <div className="selected-place-info">
                  <span className="selected-place-name">{selectedPlace.name}</span>
                  <span className="selected-place-sub">{selectedPlace.address}</span>
                </div>
                <button
                  id="btn-search-route-here"
                  type="button"
                  className="btn-primary"
                  onClick={handleRouteHereFromSearch}
                >
                  여기로 길찾기
                </button>
              </div>
            )}

            {searchLoading ? (
              <p className="sheet-empty">장소를 찾고 있어요...</p>
            ) : searchResults.length > 0 ? (
              <div className="result-list">
                {searchResults.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    className="result-item"
                    onClick={() => handleSelectPlace(place)}
                  >
                    <span className="result-name">{place.name}</span>
                    <span className="result-address">{place.address}</span>
                  </button>
                ))}
              </div>
            ) : searchSubmitted ? (
              <p className="sheet-empty">일치하는 장소를 찾지 못했어요</p>
            ) : (
              <p className="sheet-empty">예: 서울역, 남산타워, 경복궁</p>
            )}
          </div>
        </section>
      )}

      {activePanel === 'route' && (
        <section className="bottom-sheet" aria-label="길찾기">
          <header className="sheet-header">
            <h2 className="sheet-title">길찾기</h2>
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => setActivePanel(null)}
            >
              닫기
            </button>
          </header>
          <div className="sheet-body">
            <form className="route-inputs" onSubmit={(e) => void handleFindRoute(e)}>
              <div className="route-row">
                <input
                  id="input-route-from"
                  type="text"
                  className="sheet-input"
                  placeholder="출발지 입력"
                  value={routeFromText}
                  onChange={(e) => {
                    setRouteFromText(e.target.value);
                    setRouteFromCoord(null);
                  }}
                />
                <button
                  type="button"
                  className="route-chip-btn"
                  onClick={handleUseMyLocationForStart}
                >
                  내 위치
                </button>
              </div>

              <div className="route-row">
                <input
                  id="input-route-to"
                  type="text"
                  className="sheet-input"
                  placeholder="도착지 입력"
                  value={routeToText}
                  onChange={(e) => {
                    setRouteToText(e.target.value);
                    setRouteToCoord(null);
                  }}
                />
                <button
                  type="button"
                  className="route-chip-btn"
                  onClick={handleSwapRoute}
                  title="출발/도착 바꾸기"
                >
                  전환
                </button>
              </div>

              <div className="route-mode-row">
                <div className="route-mode-pills">
                  <button
                    type="button"
                    className={`mode-pill ${routeMode === 'driving' ? 'active' : ''}`}
                    onClick={() => setRouteMode('driving')}
                  >
                    자동차
                  </button>
                  <button
                    type="button"
                    className={`mode-pill ${routeMode === 'foot' ? 'active' : ''}`}
                    onClick={() => setRouteMode('foot')}
                  >
                    도보
                  </button>
                </div>
                <button
                  id="btn-find-route"
                  type="submit"
                  className="btn-primary"
                  disabled={routeLoading}
                >
                  {routeLoading ? '탐색 중...' : '경로 찾기'}
                </button>
              </div>
            </form>

            {routeResult && (
              <div className="route-summary">
                <div className="route-stats">
                  <span className="route-duration">{formatDuration(routeResult.durationSeconds)}</span>
                  <span className="route-distance">{formatDistance(routeResult.distanceMeters)}</span>
                </div>
                <button
                  id="btn-clear-route"
                  type="button"
                  className="btn-secondary"
                  onClick={handleClearRoute}
                >
                  경로 지우기
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {activePanel === 'settings' && (
        <section className="bottom-sheet" aria-label="지도 설정">
          <header className="sheet-header">
            <h2 className="sheet-title">설정</h2>
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => setActivePanel(null)}
            >
              닫기
            </button>
          </header>
          <div className="sheet-body">
            <div className="setting-list">
              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">지명 표시</span>
                  <span className="setting-desc">도시, 동네, 강·바다 이름 표시</span>
                </div>
                <button
                  id="toggle-place-labels"
                  type="button"
                  role="switch"
                  aria-checked={settings.showPlaceLabels}
                  className={`toggle-switch ${settings.showPlaceLabels ? 'on' : ''}`}
                  onClick={() => toggleSetting('showPlaceLabels')}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">도로명 표시</span>
                  <span className="setting-desc">도로 번호 및 길 이름 라벨</span>
                </div>
                <button
                  id="toggle-road-labels"
                  type="button"
                  role="switch"
                  aria-checked={settings.showRoadLabels}
                  className={`toggle-switch ${settings.showRoadLabels ? 'on' : ''}`}
                  onClick={() => toggleSetting('showRoadLabels')}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">가게·POI 표시</span>
                  <span className="setting-desc">주변 시설 및 상점 아이콘</span>
                </div>
                <button
                  id="toggle-poi-labels"
                  type="button"
                  role="switch"
                  aria-checked={settings.showPoiLabels}
                  className={`toggle-switch ${settings.showPoiLabels ? 'on' : ''}`}
                  onClick={() => toggleSetting('showPoiLabels')}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">건물 표시</span>
                  <span className="setting-desc">지도 위 건물 외형 및 3D 입체</span>
                </div>
                <button
                  id="toggle-buildings"
                  type="button"
                  role="switch"
                  aria-checked={settings.showBuildings}
                  className={`toggle-switch ${settings.showBuildings ? 'on' : ''}`}
                  onClick={() => toggleSetting('showBuildings')}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">수면 1m 입체 깊이</span>
                  <span className="setting-desc">확대 시 강·바다를 육지보다 1m 낮게 표현</span>
                </div>
                <button
                  id="toggle-water-depth"
                  type="button"
                  role="switch"
                  aria-checked={settings.waterDepth3D}
                  className={`toggle-switch ${settings.waterDepth3D ? 'on' : ''}`}
                  onClick={() => toggleSetting('waterDepth3D')}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">도로 블록 표현</span>
                  <span className="setting-desc">도로를 마인크래프트 블록(아스팔트·조약돌·흙길)으로 표현</span>
                </div>
                <button
                  id="toggle-block-roads"
                  type="button"
                  role="switch"
                  aria-checked={settings.blockRoads}
                  className={`toggle-switch ${settings.blockRoads ? 'on' : ''}`}
                  onClick={() => toggleSetting('blockRoads')}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">지형 고도 (산·언덕 블록)</span>
                  <span className="setting-desc">실제 해발 고도 데이터로 1m 블록 지형을 쌓아 표현</span>
                </div>
                <button
                  id="toggle-terrain-elevation"
                  type="button"
                  role="switch"
                  aria-checked={settings.terrainElevation}
                  className={`toggle-switch ${settings.terrainElevation ? 'on' : ''}`}
                  onClick={() => toggleSetting('terrainElevation')}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
            </div>

            <button
              id="btn-open-pack-from-settings"
              type="button"
              className="setting-link-btn"
              onClick={() => {
                setActivePanel(null);
                setPackModalOpen(true);
              }}
            >
              <span>텍스처 팩 관리</span>
              <span style={{ color: 'var(--color-text-muted)', fontSize: '12px' }}>
                {customPack ? customPack.name : '기본 텍스처'}
              </span>
            </button>

            <p className="setting-footer-version">Cubro v{__APP_VERSION__}</p>
          </div>
        </section>
      )}

      {/* Floating Bottom Control Bar */}
      <nav className="bottom-bar" aria-label="하단 제어바">
        <button
          id="tab-search"
          type="button"
          className={`bottom-bar-btn ${activePanel === 'search' ? 'active' : ''}`}
          onClick={() => togglePanel('search')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <span>위치 검색</span>
        </button>

        <button
          id="tab-route"
          type="button"
          className={`bottom-bar-btn ${activePanel === 'route' ? 'active' : ''}`}
          onClick={() => togglePanel('route')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="6" cy="18" r="2.5" />
            <circle cx="18" cy="6" r="2.5" />
            <path d="M8.5 18H13a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h4.5" />
          </svg>
          <span>길찾기</span>
        </button>

        <button
          id="tab-settings"
          type="button"
          className={`bottom-bar-btn ${activePanel === 'settings' ? 'active' : ''}`}
          onClick={() => togglePanel('settings')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.42 1.08H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span>설정</span>
        </button>
      </nav>

      {packModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="텍스처 팩"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPackModalOpen(false);
          }}
        >
          <div className="modal-card">
            <header className="modal-header">
              <div>
                <h2 className="modal-title">텍스처 팩</h2>
                <p className="modal-subtitle">
                  원본 마인크래프트 .jar / .zip을 기기에서만 안전하게 불러와요
                </p>
              </div>
              <button
                id="btn-close-pack-modal"
                type="button"
                className="modal-close-btn"
                onClick={() => setPackModalOpen(false)}
                aria-label="닫기"
              >
                닫기
              </button>
            </header>

            <div className="modal-body">
              <div className="pack-status-row">
                <span className={`pack-status-badge ${customPack ? 'active' : ''}`}>
                  {customPack
                    ? `적용됨 · ${customPack.name} (${customPack.matchedCount}종)`
                    : '기본 텍스처 사용 중'}
                </span>
              </div>

              <div
                className={`pack-dropzone ${dragOver ? 'drag-over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleLoadPackFile(file);
                }}
              >
                <input
                  ref={fileInputRef}
                  id="input-texture-pack"
                  type="file"
                  accept=".jar,.zip,application/java-archive,application/zip"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleLoadPackFile(file);
                    e.target.value = '';
                  }}
                />
                <p className="pack-drop-title">파일을 끌어다 놓거나 버튼을 눌러 주세요</p>
                <p className="pack-drop-hint">
                  경로 예시: <code>.minecraft/versions/&lt;버전&gt;/&lt;버전&gt;.jar</code>
                  <br />
                  서버에 업로드되지 않고 이 기기에만 저장돼요.
                </p>
                <div className="pack-actions">
                  <button
                    id="btn-load-pack"
                    type="button"
                    className="btn-primary"
                    disabled={packLoading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {packLoading ? '불러오는 중...' : '마크 .jar / .zip 불러오기'}
                  </button>
                  {customPack && (
                    <button
                      id="btn-reset-pack"
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleResetPack()}
                    >
                      기본값 복원
                    </button>
                  )}
                </div>
              </div>

              <section>
                <h3 className="pack-grid-title">
                  적용된 블록 텍스처 ({customPack ? customPack.matchedCount : BLOCK_KEYS.length}/
                  {BLOCK_KEYS.length})
                </h3>
                <div className="pack-grid">
                  {BLOCK_KEYS.map((key) => {
                    const customUrl = customPack?.textures[key];
                    const src = customUrl ?? getDefaultBlockTextureUrl(key);
                    return (
                      <div
                        key={key}
                        className={`pack-tile ${customUrl ? 'is-custom' : ''}`}
                        title={key}
                      >
                        <img src={src} alt={key} className="pack-tile-img" />
                        <span className="pack-tile-label">{key.replace(/_/g, ' ')}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </main>
  );
}
