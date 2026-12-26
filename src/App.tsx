import { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl, { Map as MapLibreMap, Marker } from 'maplibre-gl';

const SEOUL_CENTER: [number, number] = [126.978, 37.5665];
const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_PITCH = 45;

export default function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const userMarkerRef = useRef<Marker | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [is3D, setIs3D] = useState(true);
  const [bearing, setBearing] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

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

    map.on('rotate', () => {
      setBearing(map.getBearing());
    });

    mapRef.current = map;

    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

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
      </aside>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </main>
  );
}
