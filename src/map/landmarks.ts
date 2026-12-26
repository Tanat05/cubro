export const STYLE_LANDMARK_PALACE = 6;
export const STYLE_LANDMARK_RED_WHITE = 7;
export const STYLE_LANDMARK_SANDSTONE = 8;
export const STYLE_LANDMARK_SPIRE = 9;

export type LandmarkType =
  | 'spire_deck'
  | 'tapered_supertall'
  | 'palace'
  | 'red_white_tower'
  | 'eiffel'
  | 'statue'
  | 'art_deco'
  | 'clock_tower'
  | 'pyramid'
  | 'burj';

export interface WorldLandmark {
  name: string;
  lng: number;
  lat: number;
  radiusM: number;
  type: LandmarkType;
}

export const WORLD_LANDMARKS: readonly WorldLandmark[] = [
  { name: 'N Seoul Tower', lng: 126.9882, lat: 37.5512, radiusM: 22, type: 'spire_deck' },
  { name: 'Lotte World Tower', lng: 127.1025, lat: 37.5125, radiusM: 32, type: 'tapered_supertall' },
  { name: 'Gyeongbokgung Geunjeongjeon', lng: 126.977, lat: 37.5788, radiusM: 24, type: 'palace' },
  { name: 'Tokyo Tower', lng: 139.7454, lat: 35.6586, radiusM: 28, type: 'red_white_tower' },
  { name: 'Eiffel Tower', lng: 2.2945, lat: 48.8584, radiusM: 42, type: 'eiffel' },
  { name: 'Statue of Liberty', lng: -74.0445, lat: 40.6892, radiusM: 22, type: 'statue' },
  { name: 'Empire State Building', lng: -73.9857, lat: 40.7484, radiusM: 34, type: 'art_deco' },
  { name: 'Big Ben', lng: -0.1246, lat: 51.5007, radiusM: 12, type: 'clock_tower' },
  { name: 'Great Pyramid of Giza', lng: 31.1342, lat: 29.9792, radiusM: 115, type: 'pyramid' },
  { name: 'Burj Khalifa', lng: 55.2744, lat: 25.1972, radiusM: 45, type: 'burj' },
];

function lngLatToBlock(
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

function sampleLandmarkCell(
  type: LandmarkType,
  dx: number,
  dy: number,
): { height: number; style: number } | null {
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  const maxD = Math.max(adx, ady);
  const dist = Math.hypot(dx, dy);

  switch (type) {
    case 'spire_deck': {
      // N Seoul Tower: wide octagonal pavilion base, slender shaft, glowing observation pod, tall antenna
      if (dist <= 2) return { height: 236, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 4.5) return { height: 185, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 11) return { height: 145, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 14) return { height: 128, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 20) return { height: 18, style: STYLE_LANDMARK_SPIRE };
      return null;
    }

    case 'tapered_supertall': {
      // Lotte World Tower: tall gracefully tapered square-to-slender supertall glass tower
      if (maxD > 28) return null;
      const t = 1 - maxD / 28;
      if (maxD <= 5) return { height: 555, style: STYLE_LANDMARK_SPIRE };
      if (maxD <= 9) return { height: 510, style: STYLE_LANDMARK_SPIRE };
      if (maxD <= 14) return { height: 420, style: STYLE_LANDMARK_SPIRE };
      if (maxD <= 20) return { height: 290, style: STYLE_LANDMARK_SPIRE };
      return { height: Math.max(40, Math.round(90 + t * 200)), style: STYLE_LANDMARK_SPIRE };
    }

    case 'palace': {
      // Gyeongbokgung Geunjeongjeon: double-tiered Joseon stone podium + hipped dark roof + eaves
      if (adx > 22 || ady > 18) return null;
      if (adx <= 12 && ady <= 9) {
        const tier = Math.max(adx / 12, ady / 9);
        const roofH = Math.round(32 - tier * 8);
        return { height: roofH, style: STYLE_LANDMARK_PALACE };
      }
      if (adx <= 16 && ady <= 12) return { height: 16, style: STYLE_LANDMARK_PALACE };
      return { height: 6, style: STYLE_LANDMARK_PALACE };
    }

    case 'red_white_tower': {
      // Tokyo Tower: classic red & white lattice tower with two observation decks
      if (maxD > 26) return null;
      if (dist <= 2) return { height: 332, style: STYLE_LANDMARK_RED_WHITE };
      if (maxD <= 5) return { height: 260, style: STYLE_LANDMARK_RED_WHITE };
      if (maxD <= 8) return { height: 215, style: STYLE_LANDMARK_RED_WHITE };
      if (maxD <= 13) return { height: 150, style: STYLE_LANDMARK_RED_WHITE };
      if (maxD <= 19) return { height: 95, style: STYLE_LANDMARK_RED_WHITE };
      return { height: 45, style: STYLE_LANDMARK_RED_WHITE };
    }

    case 'eiffel': {
      // Eiffel Tower: four broad corner legs rising to 3 stepped iron decks and spire
      if (maxD > 40) return null;
      if (dist <= 2.5) return { height: 330, style: STYLE_LANDMARK_SPIRE };
      if (maxD <= 6) return { height: 285, style: STYLE_LANDMARK_SPIRE };
      if (maxD <= 11) return { height: 220, style: STYLE_LANDMARK_SPIRE };
      if (maxD <= 18) return { height: 125, style: STYLE_LANDMARK_SPIRE };
      if (maxD <= 28) return { height: 65, style: STYLE_LANDMARK_SPIRE };
      // Corner legs
      if (adx >= 18 && ady >= 18) return { height: 55, style: STYLE_LANDMARK_SPIRE };
      return null;
    }

    case 'statue': {
      // Statue of Liberty: star-shaped stone pedestal + rising figure + torch arm
      if (maxD > 20) return null;
      if (dist <= 2) return { height: 93, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 5) return { height: 76, style: STYLE_LANDMARK_SPIRE };
      if (maxD <= 9) return { height: 46, style: STYLE_LANDMARK_SANDSTONE };
      if (maxD <= 15) return { height: 22, style: STYLE_LANDMARK_SANDSTONE };
      return { height: 10, style: STYLE_LANDMARK_SANDSTONE };
    }

    case 'art_deco': {
      // Empire State Building: dramatic stepped Art Deco setbacks + mooring mast spire
      if (adx > 30 || ady > 22) return null;
      if (dist <= 2) return { height: 443, style: STYLE_LANDMARK_SANDSTONE };
      if (maxD <= 6) return { height: 381, style: STYLE_LANDMARK_SANDSTONE };
      if (adx <= 12 && ady <= 10) return { height: 315, style: STYLE_LANDMARK_SANDSTONE };
      if (adx <= 18 && ady <= 14) return { height: 245, style: STYLE_LANDMARK_SANDSTONE };
      if (adx <= 24 && ady <= 18) return { height: 145, style: STYLE_LANDMARK_SANDSTONE };
      return { height: 62, style: STYLE_LANDMARK_SANDSTONE };
    }

    case 'clock_tower': {
      // Big Ben (Elizabeth Tower): crisp square sandstone clock tower with pyramidal spire
      if (maxD > 11) return null;
      if (maxD <= 2) return { height: 96, style: STYLE_LANDMARK_SANDSTONE };
      if (maxD <= 5) return { height: 78, style: STYLE_LANDMARK_SANDSTONE };
      if (maxD <= 8) return { height: 62, style: STYLE_LANDMARK_SANDSTONE };
      return { height: 48, style: STYLE_LANDMARK_SANDSTONE };
    }

    case 'pyramid': {
      // Great Pyramid of Giza: exact stepped sandstone pyramid
      if (maxD > 115) return null;
      const step = Math.floor(maxD / 4);
      const height = Math.max(4, Math.round(139 - step * 4.8));
      return { height, style: STYLE_LANDMARK_SANDSTONE };
    }

    case 'burj': {
      // Burj Khalifa: Y-shaped / spiraling setback supertall spire
      if (dist > 44) return null;
      if (dist <= 3) return { height: 828, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 7) return { height: 690, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 13) return { height: 550, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 20) return { height: 410, style: STYLE_LANDMARK_SPIRE };
      if (dist <= 29) return { height: 270, style: STYLE_LANDMARK_SPIRE };
      // Three radiating Y-wings
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const norm = ((angle % 120) + 120) % 120;
      if (norm < 24 || norm > 96) {
        const wingT = 1 - dist / 44;
        return { height: Math.max(60, Math.round(90 + wingT * 240)), style: STYLE_LANDMARK_SPIRE };
      }
      return null;
    }
  }
}

/**
 * Stamps 10 dedicated 3D voxel world landmarks directly into the building
 * `heightGrid` and `styleGrid` when a landmark falls inside the current viewport.
 */
export function stampLandmarksIntoGrid(
  heightGrid: Uint16Array,
  styleGrid: Uint8Array,
  minBx: number,
  minBy: number,
  w: number,
  h: number,
  cellStep: number,
  worldBlocks: number,
): void {
  const maxBx = minBx + w * cellStep;
  const maxBy = minBy + h * cellStep;

  for (const lm of WORLD_LANDMARKS) {
    const [cbx, cby] = lngLatToBlock(lm.lng, lm.lat, worldBlocks);
    if (
      cbx + lm.radiusM < minBx ||
      cbx - lm.radiusM > maxBx ||
      cby + lm.radiusM < minBy ||
      cby - lm.radiusM > maxBy
    ) {
      continue;
    }

    const cx0 = Math.max(0, Math.floor((cbx - lm.radiusM - minBx) / cellStep));
    const cx1 = Math.min(w - 1, Math.ceil((cbx + lm.radiusM - minBx) / cellStep));
    const cy0 = Math.max(0, Math.floor((cby - lm.radiusM - minBy) / cellStep));
    const cy1 = Math.min(h - 1, Math.ceil((cby + lm.radiusM - minBy) / cellStep));

    for (let cy = cy0; cy <= cy1; cy++) {
      const by = minBy + (cy + 0.5) * cellStep;
      const dy = by - cby;
      const rowOff = cy * w;
      for (let cx = cx0; cx <= cx1; cx++) {
        const bx = minBx + (cx + 0.5) * cellStep;
        const dx = bx - cbx;
        const sample = sampleLandmarkCell(lm.type, dx, dy);
        if (!sample) continue;
        const idx = rowOff + cx;
        heightGrid[idx] = sample.height;
        styleGrid[idx] = sample.style;
      }
    }
  }
}
