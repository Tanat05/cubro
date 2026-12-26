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
  haversineMeters,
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
import {
  formatDurationLocalized,
  formatTurnInstruction,
  getTranslations,
  LANGUAGE_OPTIONS,
  loadLanguage,
  saveLanguage,
  type Language,
} from './i18n';
import { applyPixelPoiLayer } from './map/pixelPoiIcons';

const SEOUL_CENTER: [number, number] = [126.978, 37.5665];
const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_PITCH = 45;

type BottomPanel = 'search' | 'route' | 'settings' | null;

function createMinecraftMapPointerElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'user-location-marker';
  el.innerHTML = `<svg viewBox="0 0 5 7" width="18" height="25" shape-rendering="crispEdges" aria-hidden="true">
    <rect x="2" y="0" width="1" height="1" fill="#000000" />
    <rect x="1" y="1" width="1" height="1" fill="#000000" />
    <rect x="2" y="1" width="1" height="1" fill="#FFFFFF" />
    <rect x="3" y="1" width="1" height="1" fill="#000000" />
    <rect x="0" y="2" width="1" height="4" fill="#000000" />
    <rect x="4" y="2" width="1" height="4" fill="#000000" />
    <rect x="1" y="2" width="1" height="1" fill="#DCDCDC" />
    <rect x="2" y="2" width="1" height="1" fill="#FFFFFF" />
    <rect x="3" y="2" width="1" height="1" fill="#E5E5E5" />
    <rect x="1" y="3" width="1" height="1" fill="#E5E5E5" />
    <rect x="2" y="3" width="1" height="1" fill="#FFFFFF" />
    <rect x="3" y="3" width="1" height="1" fill="#DCDCDC" />
    <rect x="1" y="4" width="1" height="1" fill="#D4D4D4" />
    <rect x="2" y="4" width="1" height="1" fill="#F5F5F5" />
    <rect x="3" y="4" width="1" height="1" fill="#C8C8C8" />
    <rect x="1" y="5" width="1" height="1" fill="#C0C0C0" />
    <rect x="2" y="5" width="1" height="1" fill="#E0E0E0" />
    <rect x="3" y="5" width="1" height="1" fill="#B0B0B0" />
    <rect x="1" y="6" width="3" height="1" fill="#000000" />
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
  const followLocationRef = useRef(false);
  const followPauseUntilRef = useRef(0);
  const isUserZoomingRef = useRef(false);
  const targetUserCoordsRef = useRef<[number, number] | null>(null);
  const displayUserCoordsRef = useRef<[number, number] | null>(null);
  const targetHeadingRef = useRef<number>(0);
  const displayHeadingRef = useRef<number>(0);
  const smoothRafRef = useRef<number | null>(null);
  const orientationListenerRef = useRef<((e: DeviceOrientationEvent) => void) | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [is3D, setIs3D] = useState(true);
  const is3DRef = useRef(true);
  is3DRef.current = is3D;
  const [lang, setLang] = useState<Language>(() => loadLanguage());
  const langRef = useRef<Language>(lang);
  langRef.current = lang;
  const t = getTranslations(lang);
  const tRef = useRef(t);
  tRef.current = t;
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

  // Live turn-by-turn navigation state
  const [navigating, setNavigating] = useState(false);
  const [navStepIndex, setNavStepIndex] = useState(0);
  const [navDistanceToTurn, setNavDistanceToTurn] = useState<number>(0);
  const [navVoiceEnabled, setNavVoiceEnabled] = useState(true);
  const navVoiceRef = useRef(true);
  navVoiceRef.current = navVoiceEnabled;
  const navWatchIdRef = useRef<number | null>(null);
  const lastSpokenStepRef = useRef<number>(-1);
  const navStepIndexRef = useRef<number>(0);
  navStepIndexRef.current = navStepIndex;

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
      maxPitch: 60,
      attributionControl: { compact: true },
    });

    map.on('style.load', () => {
      styleLoadedRef.current = true;
      applyGroundBlockLayers(map);
      applyPixelPoiLayer(map, settingsRef.current.showPoiLabels);
      applyMapVisibilitySettings(map, settingsRef.current);

      voxelControllerRef.current?.destroy();
      const controller = createVoxelGroundLayer(map);
      controller.setWaterDepthEnabled(settingsRef.current.waterDepth3D && is3DRef.current);
      controller.setBlockRoadsEnabled(settingsRef.current.blockRoads);
      controller.setFlat2D(!is3DRef.current);
      controller.setTerrainElevationEnabled(settingsRef.current.terrainElevation && is3DRef.current);
      controller.setLowQualityMode(settingsRef.current.lowQualityMode);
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
      buildingController.setLowQualityMode(settingsRef.current.lowQualityMode);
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
    const onDragStart = () => {
      if (followLocationRef.current) {
        followLocationRef.current = false;
        setTrackingLocation(false);
      }
    };
    const onZoomStart = () => {
      isUserZoomingRef.current = true;
      followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 300);
    };
    const onZoomEnd = () => {
      isUserZoomingRef.current = false;
      followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 120);
    };
    const onWheel = () => {
      followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 320);
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        isUserZoomingRef.current = true;
        followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 400);
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 250);
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        isUserZoomingRef.current = false;
      }
    };
    const canvas = map.getCanvasContainer();
    map.on('move', syncMarkerElevations);
    map.on('zoom', syncMarkerElevations);
    map.on('dragstart', onDragStart);
    map.on('zoomstart', onZoomStart);
    map.on('zoomend', onZoomEnd);
    canvas.addEventListener('wheel', onWheel, { passive: true });
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: true });
    canvas.addEventListener('touchend', onTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', onTouchEnd, { passive: true });

    mapRef.current = map;

    return () => {
      map.off('move', syncMarkerElevations);
      map.off('zoom', syncMarkerElevations);
      map.off('dragstart', onDragStart);
      map.off('zoomstart', onZoomStart);
      map.off('zoomend', onZoomEnd);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
      if (smoothRafRef.current !== null) {
        window.cancelAnimationFrame(smoothRafRef.current);
        smoothRafRef.current = null;
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (navWatchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(navWatchIdRef.current);
        navWatchIdRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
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
    voxelControllerRef.current?.setLowQualityMode(settings.lowQualityMode);
    voxelBuildingRef.current?.setVisible(settings.showBuildings);
    voxelBuildingRef.current?.setFlat2D(!is3D);
    voxelBuildingRef.current?.setWaterDepthEnabled(depthActive);
    voxelBuildingRef.current?.setTerrainElevationEnabled(elevActive);
    voxelBuildingRef.current?.setLowQualityMode(settings.lowQualityMode);
    syncMarkerElevations();
  }, [is3D, settings, syncMarkerElevations]);

  // Persist language choice and reflect it in document metadata
  useEffect(() => {
    saveLanguage(lang);
    document.documentElement.lang = lang;
  }, [lang]);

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
        showToast(tRef.current.toastPackApplied(loaded.name, loaded.matchedCount, loaded.totalKeys));
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'NO_MINECRAFT_TEXTURES') {
          showToast(tRef.current.toastPackNoTextures);
        } else {
          showToast(tRef.current.toastPackReadError);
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
    showToast(tRef.current.toastPackReset);
  }, [showToast]);

  const handleZoomIn = () => {
    const map = mapRef.current;
    if (!map) return;
    followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 280);
    map.zoomIn({ duration: 220 });
  };

  const handleZoomOut = () => {
    const map = mapRef.current;
    if (!map) return;
    followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 280);
    map.zoomOut({ duration: 220 });
  };

  const handleResetNorth = () => {
    const map = mapRef.current;
    if (!map) return;
    followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 360);
    map.easeTo({ bearing: 0, duration: 320 });
  };

  const handleToggle3D = () => {
    const map = mapRef.current;
    const next = !is3D;
    setIs3D(next);
    if (!map) return;
    followPauseUntilRef.current = Math.max(followPauseUntilRef.current, performance.now() + 480);
    map.stop();
    map.easeTo({
      pitch: next ? DEFAULT_PITCH : 0,
      bearing: next ? map.getBearing() : 0,
      duration: 420,
      essential: true,
    });
  };

  const startSmoothFollowLoop = useCallback(() => {
    if (smoothRafRef.current !== null) return;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const alpha = 1 - Math.exp(-dt * 7);

      const target = targetUserCoordsRef.current;
      const display = displayUserCoordsRef.current;
      const map = mapRef.current;

      if (target && display && map) {
        const nextLng = display[0] + (target[0] - display[0]) * alpha;
        const nextLat = display[1] + (target[1] - display[1]) * alpha;
        displayUserCoordsRef.current = [nextLng, nextLat];
        lastUserCoordsRef.current = displayUserCoordsRef.current;

        // Shortest-angle interpolation for smooth heading rotation
        let diff = ((targetHeadingRef.current - displayHeadingRef.current + 540) % 360) - 180;
        if (Math.abs(diff) < 0.05) {
          displayHeadingRef.current = targetHeadingRef.current;
        } else {
          displayHeadingRef.current = (displayHeadingRef.current + diff * alpha + 360) % 360;
        }
        userHeadingRef.current = displayHeadingRef.current;

        if (userMarkerRef.current) {
          userMarkerRef.current.setLngLat(displayUserCoordsRef.current);
          userMarkerRef.current.setRotation(displayHeadingRef.current);
          syncMarkerElevations();
        }

        if (
          followLocationRef.current &&
          now >= followPauseUntilRef.current &&
          !isUserZoomingRef.current &&
          !map.isZooming() &&
          !map.isRotating() &&
          !map.isEasing()
        ) {
          const curCenter = map.getCenter();
          if (
            Math.abs(curCenter.lng - displayUserCoordsRef.current[0]) > 1e-6 ||
            Math.abs(curCenter.lat - displayUserCoordsRef.current[1]) > 1e-6
          ) {
            map.jumpTo({ center: displayUserCoordsRef.current });
          }
        }
      }

      smoothRafRef.current = window.requestAnimationFrame(step);
    };

    smoothRafRef.current = window.requestAnimationFrame(step);
  }, [syncMarkerElevations]);

  const handleLocateMe = () => {
    const map = mapRef.current;
    if (!('geolocation' in navigator)) {
      showToast(tRef.current.toastGeoUnsupported);
      return;
    }

    followLocationRef.current = true;
    setTrackingLocation(true);

    // Already tracking: smoothly re-center on latest live coordinate and resume continuous follow
    if (watchIdRef.current !== null && targetUserCoordsRef.current && map) {
      followPauseUntilRef.current = performance.now() + 720;
      startSmoothFollowLoop();
      map.flyTo({
        center: targetUserCoordsRef.current,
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
            targetHeadingRef.current = heading;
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
        targetUserCoordsRef.current = coords;
        const currentMap = mapRef.current;
        if (!currentMap) return;

        if (!displayUserCoordsRef.current) {
          displayUserCoordsRef.current = [...coords];
          lastUserCoordsRef.current = displayUserCoordsRef.current;
        }

        if (!userMarkerRef.current) {
          userMarkerRef.current = new maplibregl.Marker({
            element: createMinecraftMapPointerElement(),
            rotationAlignment: 'map',
            pitchAlignment: 'map',
          })
            .setLngLat(displayUserCoordsRef.current)
            .setRotation(displayHeadingRef.current)
            .addTo(currentMap);
        }

        if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
          targetHeadingRef.current = pos.coords.heading;
        }

        startSmoothFollowLoop();

        if (isFirstFix) {
          isFirstFix = false;
          followPauseUntilRef.current = performance.now() + 920;
          currentMap.flyTo({
            center: coords,
            zoom: Math.max(currentMap.getZoom(), 16),
            pitch: is3DRef.current ? DEFAULT_PITCH : 0,
            duration: 900,
            essential: true,
          });
          showToast(tRef.current.toastTrackingStarted);
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
          followLocationRef.current = false;
          setTrackingLocation(false);
          showToast(tRef.current.toastGeoDenied);
        } else {
          showToast(tRef.current.toastGeoUnavailable);
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 1500 },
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
        showToast(tRef.current.toastSearchEmpty);
      }
    } catch {
      showToast(tRef.current.toastSearchFailed);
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
      showToast(tRef.current.toastGeoUnsupported);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const myLocLabel = tRef.current.myLocation;
        setRouteFromCoord({
          lng: pos.coords.longitude,
          lat: pos.coords.latitude,
          label: myLocLabel,
        });
        setRouteFromText(myLocLabel);
        showToast(tRef.current.toastStartSetToMyLoc);
      },
      () => {
        showToast(tRef.current.toastStartMyLocFailed);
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
      showToast(tRef.current.toastRouteNeedBoth);
      return;
    }

    setRouteLoading(true);
    try {
      let from = routeFromCoord && routeFromCoord.label === fromLabel ? routeFromCoord : null;
      let to = routeToCoord && routeToCoord.label === toLabel ? routeToCoord : null;

      if (!from) {
        const res = await searchPlaces(fromLabel);
        if (res.length === 0) {
          showToast(tRef.current.toastRouteStartNotFound);
          return;
        }
        from = { lng: res[0].lng, lat: res[0].lat, label: res[0].name };
        setRouteFromCoord(from);
        setRouteFromText(res[0].name);
      }

      if (!to) {
        const res = await searchPlaces(toLabel);
        if (res.length === 0) {
          showToast(tRef.current.toastRouteEndNotFound);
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
      showToast(
        `${formatDurationLocalized(route.durationSeconds, langRef.current)} · ${formatDistance(route.distanceMeters)}`,
      );
    } catch {
      showToast(tRef.current.toastRouteFailed);
    } finally {
      setRouteLoading(false);
    }
  };

  const speakNav = useCallback((text: string) => {
    if (!navVoiceRef.current) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = langRef.current === 'ko' ? 'ko-KR' : langRef.current === 'ja' ? 'ja-JP' : 'en-US';
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  }, []);

  const handleStopNavigation = useCallback(() => {
    if (navWatchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(navWatchIdRef.current);
      navWatchIdRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setNavigating(false);
    lastSpokenStepRef.current = -1;
    showToast(tRef.current.navEnded);
  }, [showToast]);

  const handleStartNavigation = useCallback(() => {
    if (!routeResult || routeResult.steps.length === 0) return;
    const map = mapRef.current;
    if (!('geolocation' in navigator)) {
      showToast(tRef.current.toastGeoUnsupported);
      return;
    }

    setActivePanel(null);
    setNavigating(true);
    setNavStepIndex(0);
    navStepIndexRef.current = 0;
    lastSpokenStepRef.current = -1;
    const firstStep = routeResult.steps[0];
    setNavDistanceToTurn(firstStep.distanceMeters);

    const firstText = formatTurnInstruction(
      firstStep.maneuverType,
      firstStep.modifier,
      firstStep.roadName,
      langRef.current,
    );
    showToast(tRef.current.navStarted);
    speakNav(firstText);
    lastSpokenStepRef.current = 0;

    if (map) {
      map.easeTo({
        center: firstStep.location,
        zoom: 17,
        pitch: 55,
        duration: 750,
        essential: true,
      });
    }

    if (navWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(navWatchIdRef.current);
    }

    navWatchIdRef.current = navigator.geolocation.watchPosition(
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

        const heading =
          typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
            ? pos.coords.heading
            : userHeadingRef.current;
        if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
          userHeadingRef.current = pos.coords.heading;
          userMarkerRef.current.setRotation(pos.coords.heading);
        }

        currentMap.easeTo({
          center: coords,
          bearing: heading,
          zoom: 17,
          pitch: 55,
          duration: 380,
          essential: true,
        });

        // Advance turn-by-turn step when close (< 28m)
        const steps = routeResult.steps;
        let idx = navStepIndexRef.current;
        const target = steps[idx];
        if (!target) return;

        const dist = haversineMeters(coords, target.location);
        if (dist < 28 && idx < steps.length - 1) {
          idx += 1;
          navStepIndexRef.current = idx;
          setNavStepIndex(idx);
          const nextStep = steps[idx];
          const nextDist = haversineMeters(coords, nextStep.location);
          setNavDistanceToTurn(nextDist);
          if (lastSpokenStepRef.current !== idx) {
            lastSpokenStepRef.current = idx;
            const nextText = formatTurnInstruction(
              nextStep.maneuverType,
              nextStep.modifier,
              nextStep.roadName,
              langRef.current,
            );
            speakNav(nextText);
            if (nextStep.maneuverType === 'arrive' && nextDist < 28) {
              showToast(tRef.current.navArrived);
            }
          }
        } else {
          setNavDistanceToTurn(dist);
          if (target.maneuverType === 'arrive' && dist < 20) {
            showToast(tRef.current.navArrived);
            speakNav(tRef.current.navArrived);
          }
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          showToast(tRef.current.toastGeoDenied);
          handleStopNavigation();
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 1500 },
    );
  }, [routeResult, showToast, speakNav, syncMarkerElevations, handleStopNavigation]);

  const handleClearRoute = () => {
    if (navigating) {
      handleStopNavigation();
    }
    setRouteResult(null);
    if (mapRef.current) {
      clearRouteOnMap(mapRef.current);
    }
    voxelControllerRef.current?.setRouteCoords(null);
    showToast(tRef.current.toastRouteCleared);
  };

  const togglePanel = (panel: Exclude<BottomPanel, null>) => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  };

  return (
    <main className="app-shell">
      <div ref={containerRef} className="map-canvas" aria-label={t.mapAriaLabel} />

      {/* Minimal Top-Left Brand Pill */}
      <header className="brand-pill">
        <img src="./logo.png" alt={t.appName} className="brand-logo" />
        <div className="brand-meta">
          <span className="brand-name">{t.appName}</span>
          <span className="brand-version">v{__APP_VERSION__}</span>
        </div>
      </header>

      {/* Minimal Right-Side Map Controls */}
      <aside className="map-controls" aria-label={t.mapControlsAria}>
        <button
          id="btn-reset-north"
          type="button"
          className="ctrl-btn solo"
          onClick={handleResetNorth}
          title={t.alignNorth}
          aria-label={t.alignNorth}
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
            title={t.zoomIn}
            aria-label={t.zoomIn}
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
            title={t.zoomOut}
            aria-label={t.zoomOut}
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
          title={is3D ? t.switchTo2D : t.switchTo3D}
          aria-label={is3D ? t.switchTo2D : t.switchTo3D}
        >
          {is3D ? '3D' : '2D'}
        </button>

        <button
          id="btn-locate-me"
          type="button"
          className={`ctrl-btn solo ${trackingLocation ? 'active' : ''}`}
          onClick={handleLocateMe}
          title={trackingLocation ? t.trackingLocation : t.myLocation}
          aria-label={trackingLocation ? t.trackingLocation : t.myLocation}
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
          title={t.texturePack}
          aria-label={t.texturePack}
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
        <section className="bottom-sheet" aria-label={t.searchTitle}>
          <header className="sheet-header">
            <h2 className="sheet-title">{t.searchTitle}</h2>
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => setActivePanel(null)}
            >
              {t.close}
            </button>
          </header>
          <div className="sheet-body">
            <form className="sheet-search-form" onSubmit={(e) => void handleSearchSubmit(e)}>
              <input
                id="input-search-place"
                type="text"
                className="sheet-input"
                placeholder={t.searchPlaceholder}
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
                {searchLoading ? t.searchSubmitting : t.searchSubmit}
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
                  {t.routeHere}
                </button>
              </div>
            )}

            {searchLoading ? (
              <p className="sheet-empty">{t.searchLoadingMsg}</p>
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
              <p className="sheet-empty">{t.searchNoResults}</p>
            ) : (
              <p className="sheet-empty">{t.searchExamples}</p>
            )}
          </div>
        </section>
      )}

      {activePanel === 'route' && (
        <section className="bottom-sheet" aria-label={t.routeTitle}>
          <header className="sheet-header">
            <h2 className="sheet-title">{t.routeTitle}</h2>
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => setActivePanel(null)}
            >
              {t.close}
            </button>
          </header>
          <div className="sheet-body">
            <form className="route-inputs" onSubmit={(e) => void handleFindRoute(e)}>
              <div className="route-row">
                <input
                  id="input-route-from"
                  type="text"
                  className="sheet-input"
                  placeholder={t.routeFromPlaceholder}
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
                  {t.useMyLocation}
                </button>
              </div>

              <div className="route-row">
                <input
                  id="input-route-to"
                  type="text"
                  className="sheet-input"
                  placeholder={t.routeToPlaceholder}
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
                  title={t.swapRouteTitle}
                >
                  {t.swapRoute}
                </button>
              </div>

              <div className="route-mode-row">
                <div className="route-mode-pills">
                  <button
                    type="button"
                    className={`mode-pill ${routeMode === 'driving' ? 'active' : ''}`}
                    onClick={() => setRouteMode('driving')}
                  >
                    {t.modeDriving}
                  </button>
                  <button
                    type="button"
                    className={`mode-pill ${routeMode === 'foot' ? 'active' : ''}`}
                    onClick={() => setRouteMode('foot')}
                  >
                    {t.modeWalking}
                  </button>
                </div>
                <button
                  id="btn-find-route"
                  type="submit"
                  className="btn-primary"
                  disabled={routeLoading}
                >
                  {routeLoading ? t.routeFinding : t.routeFind}
                </button>
              </div>
            </form>

            {routeResult && (
              <div className="route-summary">
                <div className="route-stats">
                  <span className="route-duration">
                    {formatDurationLocalized(routeResult.durationSeconds, lang)}
                  </span>
                  <span className="route-distance">{formatDistance(routeResult.distanceMeters)}</span>
                </div>
                <div className="pack-actions">
                  <button
                    id="btn-start-nav"
                    type="button"
                    className="btn-primary"
                    onClick={handleStartNavigation}
                  >
                    {t.startNav}
                  </button>
                  <button
                    id="btn-clear-route"
                    type="button"
                    className="btn-secondary"
                    onClick={handleClearRoute}
                  >
                    {t.routeClear}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {activePanel === 'settings' && (
        <section className="bottom-sheet" aria-label={t.settingsTitle}>
          <header className="sheet-header">
            <h2 className="sheet-title">{t.settingsTitle}</h2>
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => setActivePanel(null)}
            >
              {t.close}
            </button>
          </header>
          <div className="sheet-body">
            <div className="setting-list">
              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">{t.languageLabel}</span>
                  <span className="setting-desc">{t.languageDesc}</span>
                </div>
                <div className="route-mode-pills">
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.code}
                      id={`btn-lang-${opt.code}`}
                      type="button"
                      className={`mode-pill ${lang === opt.code ? 'active' : ''}`}
                      onClick={() => setLang(opt.code)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">{t.placeLabelsTitle}</span>
                  <span className="setting-desc">{t.placeLabelsDesc}</span>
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
                  <span className="setting-label">{t.roadLabelsTitle}</span>
                  <span className="setting-desc">{t.roadLabelsDesc}</span>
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
                  <span className="setting-label">{t.poiLabelsTitle}</span>
                  <span className="setting-desc">{t.poiLabelsDesc}</span>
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
                  <span className="setting-label">{t.buildingsTitle}</span>
                  <span className="setting-desc">{t.buildingsDesc}</span>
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
                  <span className="setting-label">{t.waterDepthTitle}</span>
                  <span className="setting-desc">{t.waterDepthDesc}</span>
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
                  <span className="setting-label">{t.blockRoadsTitle}</span>
                  <span className="setting-desc">{t.blockRoadsDesc}</span>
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
                  <span className="setting-label">{t.terrainElevTitle}</span>
                  <span className="setting-desc">{t.terrainElevDesc}</span>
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

              <div className="setting-row">
                <div className="setting-label-wrap">
                  <span className="setting-label">{t.lowQualityTitle}</span>
                  <span className="setting-desc">{t.lowQualityDesc}</span>
                </div>
                <button
                  id="toggle-low-quality"
                  type="button"
                  role="switch"
                  aria-checked={settings.lowQualityMode}
                  className={`toggle-switch ${settings.lowQualityMode ? 'on' : ''}`}
                  onClick={() => toggleSetting('lowQualityMode')}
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
              <span>{t.managePackTitle}</span>
              <span style={{ color: 'var(--color-text-muted)', fontSize: '12px' }}>
                {customPack ? customPack.name : t.defaultTexturesShort}
              </span>
            </button>

            <p className="setting-footer-version">Cubro v{__APP_VERSION__}</p>
          </div>
        </section>
      )}

      {/* Live Turn-by-Turn Navigation HUD */}
      {navigating && routeResult && (() => {
        const activeStep = routeResult.steps[navStepIndex] ?? routeResult.steps[routeResult.steps.length - 1];
        if (!activeStep) return null;
        const mod = activeStep.modifier;
        const turnInstruction = formatTurnInstruction(
          activeStep.maneuverType,
          mod,
          activeStep.roadName,
          lang,
        );
        return (
          <>
            <div className="nav-turn-banner" role="region" aria-label={turnInstruction}>
              <span className="nav-turn-icon" aria-hidden="true">
                {mod.includes('left') ? (
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 10L4 15l5 5" />
                    <path d="M20 4v7a4 4 0 0 1-4 4H4" />
                  </svg>
                ) : mod.includes('right') ? (
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 10l5 5-5 5" />
                    <path d="M4 4v7a4 4 0 0 0 4 4h12" />
                  </svg>
                ) : mod.includes('uturn') ? (
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 14L4 9l5-5" />
                    <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                  </svg>
                ) : (
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 19V5" />
                    <path d="M5 12l7-7 7 7" />
                  </svg>
                )}
              </span>
              <div className="nav-turn-text">
                <span className="nav-turn-distance">{formatDistance(navDistanceToTurn)}</span>
                <span className="nav-turn-instruction">{turnInstruction}</span>
              </div>
            </div>

            <div className="nav-bottom-hud" role="region" aria-label={t.routeTitle}>
              <div className="nav-hud-stats">
                <span className="nav-hud-duration">
                  {formatDurationLocalized(routeResult.durationSeconds, lang)}
                </span>
                <span className="nav-hud-distance">
                  {formatDistance(routeResult.distanceMeters)} {t.remaining}
                </span>
              </div>
              <button
                id="btn-nav-voice"
                type="button"
                className={`nav-hud-btn ${navVoiceEnabled ? 'active' : ''}`}
                onClick={() => setNavVoiceEnabled((v) => !v)}
              >
                {navVoiceEnabled ? t.voiceOn : t.voiceOff}
              </button>
              <button
                id="btn-nav-stop"
                type="button"
                className="nav-hud-btn danger"
                onClick={handleStopNavigation}
              >
                {t.stopNav}
              </button>
            </div>
          </>
        );
      })()}

      {/* Floating Bottom Control Bar */}
      {!navigating && (
        <nav className="bottom-bar" aria-label={t.bottomBarAria}>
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
            <span>{t.tabSearch}</span>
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
            <span>{t.tabRoute}</span>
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
            <span>{t.tabSettings}</span>
          </button>
        </nav>
      )}

      {packModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t.texturePack}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPackModalOpen(false);
          }}
        >
          <div className="modal-card">
            <header className="modal-header">
              <div>
                <h2 className="modal-title">{t.texturePack}</h2>
                <p className="modal-subtitle">{t.packModalSubtitle}</p>
              </div>
              <button
                id="btn-close-pack-modal"
                type="button"
                className="modal-close-btn"
                onClick={() => setPackModalOpen(false)}
                aria-label={t.close}
              >
                {t.close}
              </button>
            </header>

            <div className="modal-body">
              <div className="pack-status-row">
                <span className={`pack-status-badge ${customPack ? 'active' : ''}`}>
                  {customPack
                    ? t.packApplied(customPack.name, customPack.matchedCount)
                    : t.packDefaultActive}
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
                <p className="pack-drop-title">{t.packDropTitle}</p>
                <p className="pack-drop-hint">
                  {t.packDropHintPrefix}
                  <code>{t.packDropHintPath}</code>
                  <br />
                  {t.packDropHintLocal}
                </p>
                <div className="pack-actions">
                  <button
                    id="btn-load-pack"
                    type="button"
                    className="btn-primary"
                    disabled={packLoading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {packLoading ? t.packLoadingBtn : t.packLoadBtn}
                  </button>
                  {customPack && (
                    <button
                      id="btn-reset-pack"
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleResetPack()}
                    >
                      {t.packResetBtn}
                    </button>
                  )}
                </div>
              </div>

              <section>
                <h3 className="pack-grid-title">
                  {t.packGridTitle(
                    customPack ? customPack.matchedCount : BLOCK_KEYS.length,
                    BLOCK_KEYS.length,
                  )}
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
