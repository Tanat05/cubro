/**
 * Arnis-inspired (https://github.com/louis-e/arnis) procedural 3D voxel building modeling.
 *
 * Implements a fast, deterministic browser port of Arnis's roof distance grid
 * (`RoofDistanceGrid` / `roof_edge_distances`) and rooftop plant layout (`rooftops.rs`):
 * - 2-pass Manhattan edge distance transform across building footprints
 * - Pitched / hipped stepped roofs for cottages, mansions, and terracotta villas
 * - Flat-roof parapet coping rings for mid-rise, modern, and skyscraper roofs
 * - World-locked rooftop bulkheads, mechanical penthouses, and HVAC units
 * - Stepped setback crowns for supertall skyscrapers
 */

const INF_DIST = 255;

/**
 * Deterministic 2D integer hash (inspired by `rooftops.rs::hash2`) so rooftop
 * details stay locked to world block coordinates when panning or zooming.
 */
export function arnisHash2(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  h = h ^ (h >>> 16);
  return h >>> 0;
}

/**
 * Computes Manhattan distance (`1..255`) from each non-landmark building cell
 * to the nearest exterior/empty cell or different-style boundary.
 * Empty cells and landmarks (`style >= 6`) have distance `0`.
 */
export function computeBuildingEdgeDistance(
  heightGrid: Uint16Array,
  styleGrid: Uint8Array,
  w: number,
  h: number,
): Uint8Array {
  const dist = new Uint8Array(w * h);

  // Initialize interior cells to INF_DIST; exterior/landmark cells stay 0
  for (let i = 0; i < w * h; i++) {
    if (heightGrid[i] > 0 && styleGrid[i] < 6) {
      dist[i] = INF_DIST;
    }
  }

  // Forward pass: top-left -> bottom-right
  for (let cy = 0; cy < h; cy++) {
    const rowOff = cy * w;
    for (let cx = 0; cx < w; cx++) {
      const idx = rowOff + cx;
      if (dist[idx] === 0) continue;

      const style = styleGrid[idx];
      let best = dist[idx];

      // Boundary against map edge counts as distance 1
      if (cy === 0 || cx === 0) {
        best = 1;
      } else {
        const upIdx = idx - w;
        const upDist = styleGrid[upIdx] === style ? dist[upIdx] : 0;
        if (upDist + 1 < best) best = upDist + 1;

        const leftIdx = idx - 1;
        const leftDist = styleGrid[leftIdx] === style ? dist[leftIdx] : 0;
        if (leftDist + 1 < best) best = leftDist + 1;
      }

      dist[idx] = best;
    }
  }

  // Backward pass: bottom-right -> top-left
  for (let cy = h - 1; cy >= 0; cy--) {
    const rowOff = cy * w;
    for (let cx = w - 1; cx >= 0; cx--) {
      const idx = rowOff + cx;
      if (dist[idx] === 0) continue;

      const style = styleGrid[idx];
      let best = dist[idx];

      if (cy === h - 1 || cx === w - 1) {
        best = 1;
      } else {
        const downIdx = idx + w;
        const downDist = styleGrid[downIdx] === style ? dist[downIdx] : 0;
        if (downDist + 1 < best) best = downDist + 1;

        const rightIdx = idx + 1;
        const rightDist = styleGrid[rightIdx] === style ? dist[rightIdx] : 0;
        if (rightDist + 1 < best) best = rightDist + 1;
      }

      dist[idx] = best;
    }
  }

  return dist;
}

/**
 * Applies Arnis-style procedural roof geometry and rooftop structures in-place
 * to `heightGrid`. Skips empty cells and dedicated world landmarks (`style >= 6`).
 */
export function applyArnisBuildingModeling(
  heightGrid: Uint16Array,
  styleGrid: Uint8Array,
  minBx: number,
  minBy: number,
  w: number,
  h: number,
  cellStep: number,
): void {
  const dist = computeBuildingEdgeDistance(heightGrid, styleGrid, w, h);

  // Snapshot base heights and whether an edge cell touches an interior cell
  const baseHeights = new Uint16Array(heightGrid);

  for (let cy = 0; cy < h; cy++) {
    const rowOff = cy * w;
    const wy = minBy + cy * cellStep;

    for (let cx = 0; cx < w; cx++) {
      const idx = rowOff + cx;
      const bh = baseHeights[idx];
      if (bh === 0) continue;

      const style = styleGrid[idx];
      // Dedicated world landmarks keep their exact custom geometry
      if (style >= 6) continue;

      const edgeDist = dist[idx];
      if (edgeDist === 0) continue;

      // 1. Pitched / hipped stepped roofs (Villager Cottage, Woodland Mansion, Terracotta Villa)
      if (style === 0 || style === 1 || style === 2) {
        if (edgeDist > 1) {
          const maxRise = style === 1 ? 5 : 3;
          const rise = Math.min(edgeDist - 1, maxRise);
          heightGrid[idx] = bh + rise;
        }
        continue;
      }

      // 2. Mid-rise, Modern Tower, and Supertall Skyscraper (styles 3, 4, 5)
      if (style === 3 || style === 4 || style === 5) {
        let nextH = bh;

        // Flat-roof parapet coping (+1 block on outer rim adjacent to an interior cell)
        if (bh >= 12 && edgeDist === 1) {
          const hasInteriorNeighbor =
            (cy > 0 && styleGrid[idx - w] === style && dist[idx - w] >= 2) ||
            (cy + 1 < h && styleGrid[idx + w] === style && dist[idx + w] >= 2) ||
            (cx > 0 && styleGrid[idx - 1] === style && dist[idx - 1] >= 2) ||
            (cx + 1 < w && styleGrid[idx + 1] === style && dist[idx + 1] >= 2);
          if (hasInteriorNeighbor) {
            nextH += 1;
          }
        }

        // Supertall skyscraper stepped upper setback crown
        if (style === 5 && bh >= 50 && edgeDist >= 3) {
          nextH += Math.min(8, (edgeDist - 2) * 2);
        }

        // Rooftop mechanical penthouses, stair bulkheads & HVAC units (world-locked 4×4 / 6×6 grid)
        if (bh >= 14 && edgeDist >= 3) {
          const wx = minBx + cx * cellStep;
          const coarseX = Math.floor(wx / 4);
          const coarseY = Math.floor(wy / 4);
          const blockHash = arnisHash2(0x51a7c3d1, coarseX, coarseY) % 100;

          if (blockHash < 18) {
            // Stair bulkhead / penthouse (+3 or +4 blocks)
            nextH += blockHash < 8 ? 4 : 3;
          } else {
            // Secondary HVAC / vent clusters on coarser 6×6 grid
            const hvacHash = arnisHash2(0x2f6e2b1, Math.floor(wx / 6), Math.floor(wy / 6)) % 100;
            if (hvacHash < 20 && ((wx >> 1) & 1) === 0 && ((wy >> 1) & 1) === 0) {
              nextH += 2;
            }
          }
        }

        heightGrid[idx] = nextH;
      }
    }
  }
}
