import { useCallback, useEffect, useRef, useState } from 'react';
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
  findWaterAnchorLayerId,
} from './map/groundTextures';
import {
  createVoxelGroundLayer,
  VOXEL_GROUND_LAYER_ID,
  type VoxelGroundController,
} from './map/voxelGroundLayer';

const SEOUL_CENTER: [number, number] = [126.978, 37.5665];
const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_PITCH = 45;

export default function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const voxelControllerRef = useRef<VoxelGroundController | null>(null);
  const styleLoadedRef = useRef(false);
  const userMarkerRef = useRef<Marker | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [is3D, setIs3D] = useState(true);
  const [bearing, setBearing] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const [packModalOpen, setPackModalOpen] = useState(false);
  const [customPack, setCustomPack] = useState<LoadedTexturePack | null>(null);
  const customPackRef = useRef<LoadedTexturePack | null>(null);
  customPackRef.current = customPack;
  const [packLoading, setPackLoading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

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
    if (!packModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPackModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [packModalOpen]);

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

      voxelControllerRef.current?.destroy();
      const controller = createVoxelGroundLayer(map);
      voxelControllerRef.current = controller;

      if (!map.getLayer(VOXEL_GROUND_LAYER_ID)) {
        map.addLayer(controller.layer, findWaterAnchorLayerId(map));
      }
      void controller.updateAtlas(customPackRef.current);
      map.triggerRepaint();
    });

    map.on('rotate', () => {
      setBearing(map.getBearing());
    });

    mapRef.current = map;

    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      styleLoadedRef.current = false;
      voxelControllerRef.current?.destroy();
      voxelControllerRef.current = null;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Hot-swap voxel ground atlas immediately when user loads or resets a .jar / .zip pack
  useEffect(() => {
    const map = mapRef.current;
    const controller = voxelControllerRef.current;
    if (!map || !controller || !styleLoadedRef.current) return;
    let cancelled = false;
    void controller.updateAtlas(customPack).then(() => {
      if (!cancelled && mapRef.current === map) {
        map.triggerRepaint();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [customPack]);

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
    setIs3D((prev) => {
      const next = !prev;
      mapRef.current?.easeTo({ pitch: next ? DEFAULT_PITCH : 0, duration: 420 });
      return next;
    });
  };

  const handleLocateMe = () => {
    if (!('geolocation' in navigator)) {
      showToast('이 브라우저에서는 위치 기능을 지원하지 않아요');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        const map = mapRef.current;
        if (!map) return;

        if (!userMarkerRef.current) {
          const el = document.createElement('div');
          el.className = 'user-location-marker';
          userMarkerRef.current = new maplibregl.Marker({ element: el })
            .setLngLat(coords)
            .addTo(map);
        } else {
          userMarkerRef.current.setLngLat(coords);
        }

        map.flyTo({
          center: coords,
          zoom: Math.max(map.getZoom(), 16),
          pitch: is3D ? DEFAULT_PITCH : 0,
          duration: 900,
          essential: true,
        });
        showToast('현재 위치로 이동했어요');
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          showToast('현재 위치를 쓰려면 위치 권한이 필요해요');
        } else {
          showToast('위치를 확인하지 못했어요. 잠시 후 다시 시도해 주세요');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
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
          className="ctrl-btn solo"
          onClick={handleLocateMe}
          title="내 위치"
          aria-label="내 위치"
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
