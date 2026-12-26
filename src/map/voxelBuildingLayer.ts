import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import {
  type BlockKey,
  type LoadedTexturePack,
} from '../textures/texturePackStore';
import {
  BUILDING_QUERY_LAYER_ID,
  MIP_ATLAS_HEIGHT,
  MIP_TILE_PX,
  SAMPLE_MIP_ATLAS_GLSL,
  buildMipmappedAtlas,
} from './groundTextures';
import {
  ensureTerrariumTilesForBounds,
  pickDemZoom,
  sampleElevationBlocks,
} from './terrainElevation';
import { stampLandmarksIntoGrid } from './landmarks';
import { applyArnisBuildingModeling } from './arnisBuildings';

export const VOXEL_BUILDING_LAYER_ID = 'cubro-voxel-buildings';

/**
 * 2^25 blocks across Web Mercator [0, 1] — exact same 1m × 1m world grid
 * as `voxelGroundLayer.ts` so buildings align perfectly with ground blocks.
 */
const WORLD_BLOCKS = 33554432;
const MAX_GRID_DIM = 1024;
const MIN_BUILDING_ZOOM = 12.0;
const FADE_END_ZOOM = 13.0;

const BUILDING_ATLAS_KEYS: readonly BlockKey[] = [
  'cobblestone', // 0
  'oak_planks', // 1
  'spruce_planks', // 2
  'oak_log', // 3
  'stone_bricks', // 4
  'bricks', // 5
  'terracotta', // 6
  'glass', // 7
  'white_concrete', // 8
  'gray_concrete', // 9
  'black_concrete', // 10
  'deepslate_tiles', // 11
  'glowstone', // 12
  'sand', // 13
];

const BUILDING_ATLAS_COUNT = BUILDING_ATLAS_KEYS.length;

const ATLAS_FALLBACK_RGB: readonly (readonly [number, number, number])[] = [
  [136, 136, 136], // cobblestone
  [162, 130, 78], // oak_planks
  [114, 84, 48], // spruce_planks
  [102, 76, 46], // oak_log
  [122, 122, 122], // stone_bricks
  [150, 97, 83], // bricks
  [152, 94, 67], // terracotta
  [175, 224, 240], // glass
  [226, 229, 232], // white_concrete
  [90, 94, 98], // gray_concrete
  [30, 32, 38], // black_concrete
  [54, 56, 62], // deepslate_tiles
  [248, 214, 118], // glowstone
  [219, 211, 160], // sand
];

// Vertex layout: x, y, z, style, isRoof, heightBlocks, shade, bx, by
const FLOATS_PER_VERTEX = 9;
const STRIDE_BYTES = FLOATS_PER_VERTEX * 4;

const BUILDING_VERT_SRC = `
attribute vec3 a_pos;
attribute vec3 a_meta; // x = style (0..9), y = isRoof (0 or 1), z = heightBlocks
attribute float a_shade;
attribute vec2 a_blockUV;
uniform mat4 u_matrix;
varying vec3 v_meta;
varying float v_shade;
varying vec2 v_blockUV;

void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  v_meta = a_meta;
  v_shade = a_shade;
  v_blockUV = a_blockUV;
}
`;

const BUILDING_FRAG_SRC = `
precision highp float;
uniform sampler2D u_atlasTex;
uniform float u_tileCount;
uniform float u_opacity;
uniform float u_mipLevel;
uniform float u_flat2D;
uniform float u_cellStep;
varying vec3 v_meta;
varying float v_shade;
varying vec2 v_blockUV;

${SAMPLE_MIP_ATLAS_GLSL}

float pickModularTile(float style, float isRoof, float bh, vec2 blk) {
  float u = floor(blk.x);
  float y = floor(blk.y);
  float mu4 = mod(u, 4.0);
  float mu3 = mod(u, 3.0);

  if (style < 0.5) {
    // 0: Villager Village Cottage (clean spruce fascia/roof, cobble plinth, oak_log pillars, crisp 1x1 window)
    if (isRoof > 0.5 || y >= bh - 1.5) return 2.0;
    if (y < 1.0) return 0.0;
    if (mu4 < 1.0) return 3.0;
    if (y >= 2.0 && y < 3.0 && mu4 >= 2.0 && mu4 < 3.0) return 7.0;
    return 1.0;
  }

  if (style < 1.5) {
    // 1: Woodland Mansion (deep deepslate roof/eaves, cobble plinth, oak_log pillars, clean floor rhythm)
    if (isRoof > 0.5 || y >= bh - 2.5) return 11.0;
    if (y < 2.0) return 0.0;
    if (mu4 < 1.0) return 3.0;
    float fy = mod(y - 2.0, 4.0);
    if (fy >= 1.0 && fy < 3.0 && mu4 >= 1.5 && mu4 < 3.5) return 7.0;
    return 2.0;
  }

  if (style < 2.5) {
    // 2: Terracotta Villa / Townhouse (clean brick roof/trim, stone_bricks plinth, white slab, clean window)
    if (isRoof > 0.5 || y >= bh - 1.5) return 5.0;
    if (y < 1.5) return 4.0;
    if (mod(y, 3.0) < 0.8) return 8.0;
    if (mu4 >= 1.5 && mu4 < 2.5 && mod(y, 3.0) >= 1.0 && mod(y, 3.0) < 2.5) return 7.0;
    return 6.0;
  }

  if (style < 3.5) {
    // 3: Modular Brick Mid-Rise (gray_concrete roof, stone_bricks cornice/plinth/pilasters, crisp 2x2 windows)
    if (isRoof > 0.5) return 9.0;
    if (y >= bh - 1.5) return 4.0;
    if (y < 2.5) return 4.0;
    if (mu4 < 1.0) return 4.0;
    float fy = mod(y - 2.5, 4.0);
    if (fy < 1.0) return 5.0;
    if (fy >= 1.0 && fy < 3.0 && mu4 >= 1.5 && mu4 < 3.5) return 7.0;
    return 5.0;
  }

  if (style < 4.5) {
    // 4: Modern Concrete & Glass Tower (deepslate roof/plinth, crisp white_concrete frame, clean glass curtain wall)
    if (isRoof > 0.5) return 11.0;
    if (y >= bh - 1.5) return 8.0;
    if (y < 3.0) return 11.0;
    if (mod(y, 4.0) < 1.0) return 8.0;
    if (mu4 < 1.0) return 8.0;
    return 7.0;
  }

  if (style < 5.5) {
    // 5: Supertall Skyscraper (deepslate roof, glowstone crown, black_concrete plinth/spandrels, ribs, glass)
    if (isRoof > 0.5) return 11.0;
    if (y >= bh - 1.5) return 12.0;
    if (y < 3.5) return 10.0;
    if (mod(y, 4.0) < 1.0) return 10.0;
    if (mu3 < 1.0) return 11.0;
    return 7.0;
  }

  if (style < 6.5) {
    // 6: Landmark Palace (Gyeongbokgung: deepslate hipped roof, stone base, oak_log columns, terracotta, glowstone eaves)
    if (isRoof > 0.5) return 11.0;
    if (y < 4.0) return 4.0;
    if (y >= bh - 1.5) return 12.0;
    if (mu3 < 0.5) return 3.0;
    return 6.0;
  }

  if (style < 7.5) {
    // 7: Landmark Red-White Tower (Tokyo Tower: alternating white_concrete & bricks, glowstone deck)
    if (isRoof > 0.5) return 8.0;
    if (y >= 145.0 && y < 152.0) return 12.0;
    if (y >= 210.0 && y < 216.0) return 12.0;
    if (mod(floor(y / 6.0), 2.0) < 0.5) return 5.0;
    return 8.0;
  }

  if (style < 8.5) {
    // 8: Landmark Sandstone Monument (Pyramid, Big Ben, Empire State: sand & stone_bricks, glowstone accent)
    if (isRoof > 0.5) return 13.0;
    if (y >= bh - 2.0) return 12.0;
    if (mod(floor(y / 12.0), 2.0) < 0.5) return 13.0;
    if (mu4 < 0.5) return 4.0;
    return 13.0;
  }

  // 9: Landmark Iron / Glass Spire (Eiffel, Burj Khalifa, Lotte Tower, N Seoul Tower)
  if (isRoof > 0.5) return 11.0;
  if (y >= bh - 2.5) return 12.0;
  if (mod(y, 6.0) < 0.5) return 8.0;
  if (mu3 < 0.5) return 11.0;
  return 7.0;
}

void main() {
  float style = v_meta.x;
  float isRoof = v_meta.y;
  float bh = v_meta.z;

  if (u_flat2D > 1.5) {
    float step = max(1.0, u_cellStep);
    vec2 uv = v_blockUV / (step * 6.0);
    float tid = (style < 2.5 || style > 7.5) ? 1.0 : 4.0;
    if (style > 7.5 && style < 8.5) tid = 13.0;
    vec4 t = sampleMipAtlas(u_atlasTex, tid, fract(uv), u_tileCount, 0.0);
    vec2 e = fract(uv);
    float edge = (e.x < 0.02 || e.y < 0.02) ? 0.9 : 1.0;
    vec3 c = t.rgb * edge;
    if (tid < 1.5) c = mix(c, c * vec3(1.08, 1.0, 0.9), 0.5);
    gl_FragColor = vec4(c * u_opacity, u_opacity);
    return;
  }
  if (u_flat2D > 0.5) {
    vec3 mapCol;
    if (style < 0.5) mapCol = vec3(0.506, 0.337, 0.192);      // spruce roof (cottage)
    else if (style < 1.5) mapCol = vec3(0.286, 0.286, 0.310); // deepslate roof (mansion)
    else if (style < 2.5) mapCol = vec3(0.600, 0.325, 0.243); // brick/terracotta roof (villa)
    else if (style < 3.5) mapCol = vec3(0.520, 0.520, 0.520); // stone/concrete mid-rise
    else if (style < 4.5) mapCol = vec3(0.365, 0.435, 0.502); // modern glass/concrete tower
    else if (style < 5.5) mapCol = vec3(0.275, 0.314, 0.365); // skyscraper
    else if (style < 6.5) mapCol = vec3(0.340, 0.340, 0.365); // palace
    else if (style < 7.5) mapCol = vec3(0.620, 0.290, 0.240); // iron/terracotta landmark
    else if (style < 8.5) mapCol = vec3(0.969, 0.914, 0.639); // sandstone pyramid
    else mapCol = vec3(0.320, 0.380, 0.450);                  // glass landmark tower

    vec2 mapCell = floor(v_blockUV / max(1.0, u_cellStep));
    float nFine = fract(sin(dot(mapCell, vec2(127.1, 311.7))) * 43758.5453);
    float nCoarse = fract(sin(dot(floor(mapCell * 0.25), vec2(127.1, 311.7))) * 43758.5453);
    float nHeight = nCoarse * 0.65 + nFine * 0.35;
    vec2 northCell = mapCell - vec2(0.0, 1.0);
    float nNorth = fract(sin(dot(floor(northCell * 0.25), vec2(127.1, 311.7))) * 43758.5453) * 0.65 +
                   fract(sin(dot(northCell, vec2(127.1, 311.7))) * 43758.5453) * 0.35;
    float slope = nHeight - nNorth;

    float shade = 0.863; // 220/255 midtone (matches voxelGroundLayer)
    if (slope > 0.14 || nFine > 0.78) {
      shade = 1.000;     // 255/255 bright face
    } else if (slope < -0.14 || nFine < 0.20) {
      shade = 0.706;     // 180/255 shadow face
    }
    gl_FragColor = vec4(mapCol * shade * u_opacity, u_opacity);
    return;
  }

  float tileId = pickModularTile(style, isRoof, bh, v_blockUV);
  vec2 tileUV = vec2(
    fract(v_blockUV.x),
    isRoof > 0.5 ? fract(v_blockUV.y) : 1.0 - fract(v_blockUV.y)
  );
  vec4 texColor = sampleMipAtlas(u_atlasTex, tileId, tileUV, u_tileCount, u_mipLevel);

  // Slight sky-blue tint on glass blocks so windows read cleanly over concrete/planks
  vec3 rgb = texColor.rgb;
  if (abs(tileId - 7.0) < 0.5) {
    rgb = mix(vec3(0.46, 0.72, 0.88), texColor.rgb, 0.75);
  }

  // Subtle glowstone self-illumination on crowns, eaves & observation decks
  float shade = v_shade;
  if (abs(tileId - 12.0) < 0.5) {
    shade = max(shade, 0.98);
  }

  rgb *= shade;
  gl_FragColor = vec4(rgb * u_opacity, u_opacity);
}
`;

function compileShader(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkProgram(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function lngLatToBlock(lng: number, lat: number): [number, number] {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const x = (lng + 180) / 360;
  const latRad = (clampedLat * Math.PI) / 180;
  const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / (2 * Math.PI);
  return [x * WORLD_BLOCKS, y * WORLD_BLOCKS];
}

function computeFootprintStats(geometry: GeoJSON.Geometry): { areaM2: number; aspect: number } {
  let minBx = Infinity;
  let maxBx = -Infinity;
  let minBy = Infinity;
  let maxBy = -Infinity;

  const visitRing = (ring: number[][]) => {
    for (let i = 0; i < ring.length; i++) {
      const [bx, by] = lngLatToBlock(ring[i][0], ring[i][1]);
      if (bx < minBx) minBx = bx;
      if (bx > maxBx) maxBx = bx;
      if (by < minBy) minBy = by;
      if (by > maxBy) maxBy = by;
    }
  };

  if (geometry.type === 'Polygon') {
    const rings = geometry.coordinates as number[][][];
    if (rings[0]) visitRing(rings[0]);
  } else if (geometry.type === 'MultiPolygon') {
    const polys = geometry.coordinates as number[][][][];
    for (let p = 0; p < polys.length; p++) {
      if (polys[p][0]) visitRing(polys[p][0]);
    }
  }

  if (!Number.isFinite(minBx) || !Number.isFinite(maxBx)) {
    return { areaM2: 120, aspect: 1 };
  }

  const dx = Math.max(1, maxBx - minBx);
  const dy = Math.max(1, maxBy - minBy);
  return {
    areaM2: dx * dy * 0.72,
    aspect: Math.max(dx / dy, dy / dx),
  };
}

function pickBuildingStyle(heightBlocks: number, areaM2: number, aspect: number): number {
  if (heightBlocks <= 9 && areaM2 < 160) return 0; // Villager Village Cottage
  if (heightBlocks >= 7 && heightBlocks <= 18 && areaM2 >= 350) return 1; // Woodland Mansion
  if (heightBlocks <= 18 && (areaM2 < 350 || aspect > 2.2)) return 2; // Terracotta Villa / Townhouse
  if (heightBlocks <= 24) return 3; // Modular Brick Mid-Rise
  if (heightBlocks <= 48) return 4; // Modern Concrete & Glass Tower
  return 5; // Supertall Skyscraper
}

function computeBuildingOpacity(zoom: number): number {
  if (zoom <= MIN_BUILDING_ZOOM) return 0;
  if (zoom >= FADE_END_ZOOM) return 1;
  return (zoom - MIN_BUILDING_ZOOM) / (FADE_END_ZOOM - MIN_BUILDING_ZOOM);
}

function computeBuildingMipLevel(zoom: number, _pitch: number): number {
  return Math.max(0, Math.min(3.0, (16.5 - zoom) * 0.75));
}

function extractBuildingHeight(props: Record<string, unknown>): number {
  let raw = Number(props.render_height ?? props.height);
  if (!Number.isFinite(raw) || raw <= 0) {
    const levels = Number(props.levels ?? props['building:levels']);
    raw = Number.isFinite(levels) && levels > 0 ? levels * 3.5 : 6;
  }
  return Math.max(1, Math.min(1000, Math.round(raw)));
}

function drawPolygonCoords(
  ctx: CanvasRenderingContext2D,
  rings: number[][][],
  minBx: number,
  minBy: number,
  cellStep: number,
): void {
  ctx.beginPath();
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    if (!ring || ring.length < 3) continue;
    for (let i = 0; i < ring.length; i++) {
      const [bx, by] = lngLatToBlock(ring[i][0], ring[i][1]);
      const px = (bx - minBx) / cellStep;
      const py = (by - minBy) / cellStep;
      if (i === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.closePath();
  }
  ctx.fill('evenodd');
}

function pushQuad(
  out: number[],
  ax: number,
  ay: number,
  az: number,
  au: number,
  av: number,
  bx: number,
  by: number,
  bz: number,
  bu: number,
  bv: number,
  cx: number,
  cy: number,
  cz: number,
  cu: number,
  cv: number,
  dx: number,
  dy: number,
  dz: number,
  du: number,
  dv: number,
  style: number,
  isRoof: number,
  heightBlocks: number,
  shade: number,
): void {
  // Triangle 1: a, b, c
  out.push(ax, ay, az, style, isRoof, heightBlocks, shade, au, av);
  out.push(bx, by, bz, style, isRoof, heightBlocks, shade, bu, bv);
  out.push(cx, cy, cz, style, isRoof, heightBlocks, shade, cu, cv);
  // Triangle 2: a, c, d
  out.push(ax, ay, az, style, isRoof, heightBlocks, shade, au, av);
  out.push(cx, cy, cz, style, isRoof, heightBlocks, shade, cu, cv);
  out.push(dx, dy, dz, style, isRoof, heightBlocks, shade, du, dv);
}

function buildBuildingMesh(
  heightGrid: Uint16Array,
  styleGrid: Uint8Array,
  elevGrid: Uint8Array | null,
  w: number,
  h: number,
  cellStep: number,
  minBx: number,
  minBy: number,
  waterDepthEnabled: boolean,
  flat2D: boolean,
): Float32Array {
  const stepM = cellStep / WORLD_BLOCKS;
  const invWorld = 1 / WORLD_BLOCKS;
  const bankOffset = waterDepthEnabled ? 1 : 0;
  // 12 = LCM(3, 4) so mod(u, 3), mod(u, 4), and fract(u) stay locked to world coords on pan
  const uOff = ((minBx % 12) + 12) % 12;
  const vOff = ((minBy % 12) + 12) % 12;
  const out: number[] = [];

  // 1. Greedy 1D horizontal RLE roof meshing (cuts roof triangles by ~80% for 60+ FPS)
  for (let cy = 0; cy < h; cy++) {
    const rowOff = cy * w;
    const y0 = cy * stepM;
    const y1 = (cy + 1) * stepM;
    const v0 = vOff + cy * cellStep;
    const v1 = vOff + (cy + 1) * cellStep;

    let cx = 0;
    while (cx < w) {
      const bh = heightGrid[rowOff + cx];
      if (bh === 0) {
        cx++;
        continue;
      }
      const style = styleGrid[rowOff + cx];
      const groundElev = elevGrid ? elevGrid[rowOff + cx] : 0;

      let end = cx + 1;
      while (
        end < w &&
        heightGrid[rowOff + end] === bh &&
        styleGrid[rowOff + end] === style &&
        (elevGrid ? elevGrid[rowOff + end] : 0) === groundElev
      ) {
        end++;
      }

      const x0 = cx * stepM;
      const x1 = end * stepM;
      const u0 = uOff + cx * cellStep;
      const u1 = uOff + end * cellStep;
      const zBase = (groundElev + bankOffset) * invWorld;
      const zTop = flat2D ? 0 : zBase + bh * invWorld;

      pushQuad(
        out,
        x0, y0, zTop, u0, v0,
        x1, y0, zTop, u1, v0,
        x1, y1, zTop, u1, v1,
        x0, y1, zTop, u0, v1,
        style, 1, bh, 1.0,
      );

      cx = end;
    }
  }

  if (flat2D) {
    return new Float32Array(out);
  }

  // 2. Vertical facade wall pass
  for (let cy = 0; cy < h; cy++) {
    const rowOff = cy * w;
    for (let cx = 0; cx < w; cx++) {
      const bh = heightGrid[rowOff + cx];
      if (bh === 0) continue;

      const style = styleGrid[rowOff + cx];
      const x0 = cx * stepM;
      const x1 = (cx + 1) * stepM;
      const y0 = cy * stepM;
      const y1 = (cy + 1) * stepM;
      const groundElev = elevGrid ? elevGrid[rowOff + cx] : 0;
      const zBase = (groundElev + bankOffset) * invWorld;
      const zTop = zBase + bh * invWorld;

      const u0 = uOff + cx * cellStep;
      const u1 = uOff + (cx + 1) * cellStep;
      const v0 = vOff + cy * cellStep;
      const v1 = vOff + (cy + 1) * cellStep;

      // Helper computes neighbor roof elevation so walls extend down to meet sloping ground
      const emitSide = (
        ax: number, ay: number, au: number,
        bx: number, by: number, bu: number,
        nx: number, ny: number,
        shade: number,
      ) => {
        const inBounds = nx >= 0 && nx < w && ny >= 0 && ny < h;
        const nIdx = ny * w + nx;
        const nBh = inBounds ? heightGrid[nIdx] : 0;
        const nGround = inBounds && elevGrid ? elevGrid[nIdx] : groundElev;
        const myTopBlocks = groundElev + bankOffset + bh;
        const nTopBlocks =
          nBh === 0
            ? Math.min(groundElev, nGround) + bankOffset
            : nGround + bankOffset + nBh;
        if (myTopBlocks <= nTopBlocks) return;

        const zBot = nTopBlocks * invWorld;
        const vBot = Math.max(0, bh - (myTopBlocks - nTopBlocks));
        pushQuad(
          out,
          ax, ay, zTop, au, bh,
          bx, by, zTop, bu, bh,
          bx, by, zBot, bu, vBot,
          ax, ay, zBot, au, vBot,
          style, 0, bh, shade,
        );
      };

      // North face
      emitSide(x0, y0, u0, x1, y0, u1, cx, cy - 1, 0.86);
      // South face
      emitSide(x0, y1, u0, x1, y1, u1, cx, cy + 1, 0.86);
      // West face
      emitSide(x0, y0, v0, x0, y1, v1, cx - 1, cy, 0.72);
      // East face
      emitSide(x1, y0, v0, x1, y1, v1, cx + 1, cy, 0.72);
    }
  }

  return new Float32Array(out);
}

export interface VoxelBuildingController {
  layer: CustomLayerInterface;
  updateAtlas: (customPack: LoadedTexturePack | null) => Promise<void>;
  setVisible: (visible: boolean) => void;
  setWaterDepthEnabled: (enabled: boolean) => void;
  setFlat2D: (flat: boolean) => void;
  setTerrainElevationEnabled: (enabled: boolean) => void;
  setLowQualityMode: (enabled: boolean) => void;
  invalidate: () => void;
  destroy: () => void;
}

export function createVoxelBuildingLayer(map: MapLibreMap): VoxelBuildingController {
  let glRef: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  let program: WebGLProgram | null = null;
  let vertexBuffer: WebGLBuffer | null = null;
  let atlasTex: WebGLTexture | null = null;

  let aPosLoc = -1;
  let aMetaLoc = -1;
  let aShadeLoc = -1;
  let aBlockUVLoc = -1;
  let uMatrixLoc: WebGLUniformLocation | null = null;
  let uAtlasTexLoc: WebGLUniformLocation | null = null;
  let uTileCountLoc: WebGLUniformLocation | null = null;
  let uOpacityLoc: WebGLUniformLocation | null = null;
  let uMipLevelLoc: WebGLUniformLocation | null = null;
  let uFlat2DLoc: WebGLUniformLocation | null = null;
  let uCellStepLoc: WebGLUniformLocation | null = null;

  let atlasReady = false;
  let pendingAtlasData: Uint8Array | null = null;

  let visible = true;
  let waterDepthEnabled = true;
  let flat2D = false;
  let terrainElevationEnabled = false;
  let lowQualityMode = false;

  let meshActive = false;
  let gridMinBx = 0;
  let gridMinBy = 0;
  let gridW = 0;
  let gridH = 0;
  let gridCellStep = 1;
  let gridBaseStep = 1;
  let vertexCount = 0;
  let pendingMesh: Float32Array | null = null;

  let rebuildTimer: number | null = null;
  let destroyed = false;

  const offscreenCanvas = document.createElement('canvas');
  const offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });

  const uploadAtlas = (gl: WebGLRenderingContext | WebGL2RenderingContext, data: Uint8Array) => {
    if (!atlasTex) {
      atlasTex = gl.createTexture();
    }
    if (!atlasTex) return;
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      BUILDING_ATLAS_COUNT * MIP_TILE_PX,
      MIP_ATLAS_HEIGHT,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    atlasReady = true;
  };

  const updateAtlas = async (customPack: LoadedTexturePack | null): Promise<void> => {
    const buffer = await buildMipmappedAtlas(BUILDING_ATLAS_KEYS, ATLAS_FALLBACK_RGB, customPack);
    if (destroyed) return;
    pendingAtlasData = buffer;
    map.triggerRepaint();
  };

  const pickBuildingCellStep = (zoom: number, is2D: boolean): number => {
    if (is2D) {
      return Math.pow(2, Math.max(0, Math.round(17.5 - zoom)));
    }
    if (zoom >= 15.8) return 1;
    if (zoom >= 14.5) return 2;
    return 4;
  };

  const isViewportInsideGrid = (): boolean => {
    if (!meshActive) return false;
    const zoom = map.getZoom();
    if (zoom < MIN_BUILDING_ZOOM) return false;
    const desiredStep = pickBuildingCellStep(zoom, flat2D);
    if (desiredStep !== gridBaseStep) return false;

    const bounds = map.getBounds();
    const [bx0, by0] = lngLatToBlock(bounds.getWest(), bounds.getNorth());
    const [bx1, by1] = lngLatToBlock(bounds.getEast(), bounds.getSouth());
    const maxBx = gridMinBx + gridW * gridCellStep;
    const maxBy = gridMinBy + gridH * gridCellStep;
    return bx0 >= gridMinBx && bx1 <= maxBx && by0 >= gridMinBy && by1 <= maxBy;
  };

  const rebuildGrid = (): void => {
    if (destroyed || !offscreenCtx) return;

    const zoom = map.getZoom();
    if (!visible || zoom < MIN_BUILDING_ZOOM) {
      meshActive = false;
      vertexCount = 0;
      pendingMesh = null;
      map.triggerRepaint();
      return;
    }

    if (!map.getLayer(BUILDING_QUERY_LAYER_ID)) {
      return;
    }

    const baseStep = pickBuildingCellStep(zoom, flat2D);
    let cellStep = baseStep;

    const bounds = map.getBounds();
    const [viewMinBx, viewMinBy] = lngLatToBlock(bounds.getWest(), bounds.getNorth());
    const [viewMaxBx, viewMaxBy] = lngLatToBlock(bounds.getEast(), bounds.getSouth());

    const padX = Math.max(cellStep * 16, (viewMaxBx - viewMinBx) * 0.45);
    const padY = Math.max(cellStep * 16, (viewMaxBy - viewMinBy) * 0.45);

    let rawMinBx = Math.max(0, viewMinBx - padX);
    let rawMinBy = Math.max(0, viewMinBy - padY);
    let rawMaxBx = Math.min(WORLD_BLOCKS, viewMaxBx + padX);
    let rawMaxBy = Math.min(WORLD_BLOCKS, viewMaxBy + padY);

    const maxCellStep = flat2D ? 16 : Math.min(16, baseStep * 2);
    while (
      cellStep < maxCellStep &&
      (Math.ceil((rawMaxBx - rawMinBx) / cellStep) > MAX_GRID_DIM ||
        Math.ceil((rawMaxBy - rawMinBy) / cellStep) > MAX_GRID_DIM)
    ) {
      cellStep *= 2;
    }

    const maxSpan = MAX_GRID_DIM * cellStep;
    if (!flat2D && (rawMaxBx - rawMinBx > maxSpan || rawMaxBy - rawMinBy > maxSpan)) {
      const center = map.getCenter();
      const [centerBx, centerBy] = lngLatToBlock(center.lng, center.lat);
      const halfSpan = maxSpan / 2;
      rawMinBx = Math.max(0, rawMinBx, centerBx - halfSpan);
      rawMaxBx = Math.min(WORLD_BLOCKS, rawMaxBx, centerBx + halfSpan);
      rawMinBy = Math.max(0, rawMinBy, centerBy - halfSpan);
      rawMaxBy = Math.min(WORLD_BLOCKS, rawMaxBy, centerBy + halfSpan);
    }

    const minBx = Math.max(0, Math.floor(rawMinBx / cellStep) * cellStep);
    const minBy = Math.max(0, Math.floor(rawMinBy / cellStep) * cellStep);
    const maxBx = Math.min(WORLD_BLOCKS, Math.ceil(rawMaxBx / cellStep) * cellStep);
    const maxBy = Math.min(WORLD_BLOCKS, Math.ceil(rawMaxBy / cellStep) * cellStep);

    const w = Math.max(1, Math.min(MAX_GRID_DIM, Math.round((maxBx - minBx) / cellStep)));
    const h = Math.max(1, Math.min(MAX_GRID_DIM, Math.round((maxBy - minBy) / cellStep)));

    if (offscreenCanvas.width !== w || offscreenCanvas.height !== h) {
      offscreenCanvas.width = w;
      offscreenCanvas.height = h;
    }

    const features = map.queryRenderedFeatures({ layers: [BUILDING_QUERY_LAYER_ID] });
    type QueriedFeature = (typeof features)[number];
    const buckets = new Map<number, QueriedFeature[]>();

    for (const f of features) {
      if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) {
        continue;
      }
      const heightBlocks = extractBuildingHeight((f.properties ?? {}) as Record<string, unknown>);
      const { areaM2, aspect } = computeFootprintStats(f.geometry);
      const style = pickBuildingStyle(heightBlocks, areaM2, aspect);
      const bucketKey = heightBlocks * 16 + style;
      let list = buckets.get(bucketKey);
      if (!list) {
        list = [];
        buckets.set(bucketKey, list);
      }
      list.push(f);
    }

    const heightGrid = new Uint16Array(w * h);
    const styleGrid = new Uint8Array(w * h);
    offscreenCtx.imageSmoothingEnabled = false;
    const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a - b);

    for (const bucketKey of sortedKeys) {
      const list = buckets.get(bucketKey);
      if (!list || list.length === 0) continue;

      const heightBlocks = Math.floor(bucketKey / 16);
      const style = bucketKey % 16;

      offscreenCtx.clearRect(0, 0, w, h);
      offscreenCtx.fillStyle = '#ffffff';
      for (const f of list) {
        const geom = f.geometry;
        if (geom.type === 'Polygon') {
          drawPolygonCoords(offscreenCtx, geom.coordinates as number[][][], minBx, minBy, cellStep);
        } else if (geom.type === 'MultiPolygon') {
          const polys = geom.coordinates as number[][][][];
          for (let p = 0; p < polys.length; p++) {
            drawPolygonCoords(offscreenCtx, polys[p], minBx, minBy, cellStep);
          }
        }
      }

      const pixels = offscreenCtx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < w * h; i++) {
        if (pixels[i * 4 + 3] >= 128) {
          heightGrid[i] = heightBlocks;
          styleGrid[i] = style;
        }
      }
    }

    // Stamp dedicated 3D voxel world landmarks (overwriting base polygons at landmark footprints)
    stampLandmarksIntoGrid(heightGrid, styleGrid, minBx, minBy, w, h, cellStep, WORLD_BLOCKS);

    // Apply Arnis-inspired procedural roofs, parapets, rooftop penthouses, and setbacks in 3D LOD near/mid range
    if (!flat2D && !lowQualityMode && cellStep <= 2) {
      applyArnisBuildingModeling(heightGrid, styleGrid, minBx, minBy, w, h, cellStep);
    }

    let elevGrid: Uint8Array | null = null;
    if (!flat2D && !lowQualityMode && terrainElevationEnabled && zoom >= 13.5) {
      const demZ = pickDemZoom(zoom);
      ensureTerrariumTilesForBounds(minBx, minBy, maxBx, maxBy, WORLD_BLOCKS, demZ, () => {
        scheduleRebuild(60);
      });
      elevGrid = new Uint8Array(w * h);
      for (let cy = 0; cy < h; cy++) {
        const rowOff = cy * w;
        const by = minBy + (cy + 0.5) * cellStep;
        for (let cx = 0; cx < w; cx++) {
          const bx = minBx + (cx + 0.5) * cellStep;
          elevGrid[rowOff + cx] = sampleElevationBlocks(bx, by, WORLD_BLOCKS, demZ) ?? 0;
        }
      }
    }

    const mesh = buildBuildingMesh(
      heightGrid,
      styleGrid,
      elevGrid,
      w,
      h,
      cellStep,
      minBx,
      minBy,
      waterDepthEnabled && !lowQualityMode,
      flat2D || lowQualityMode,
    );

    gridMinBx = minBx;
    gridMinBy = minBy;
    gridW = w;
    gridH = h;
    gridCellStep = cellStep;
    gridBaseStep = baseStep;
    meshActive = true;
    pendingMesh = mesh;
    map.triggerRepaint();
  };

  const scheduleRebuild = (delayMs = 100): void => {
    if (destroyed) return;
    if (rebuildTimer !== null) {
      window.clearTimeout(rebuildTimer);
    }
    rebuildTimer = window.setTimeout(() => {
      rebuildTimer = null;
      rebuildGrid();
    }, delayMs);
  };

  const onMove = () => {
    if (!isViewportInsideGrid()) {
      scheduleRebuild(64);
    }
  };
  const onMoveEnd = () => scheduleRebuild(50);
  const onIdle = () => scheduleRebuild(110);
  const onSourceData = (e: { isSourceLoaded?: boolean }) => {
    if (e.isSourceLoaded) {
      scheduleRebuild(140);
    }
  };

  const layer: CustomLayerInterface = {
    id: VOXEL_BUILDING_LAYER_ID,
    type: 'custom',
    renderingMode: '3d',

    onAdd(_map, gl) {
      glRef = gl;

      program = linkProgram(gl, BUILDING_VERT_SRC, BUILDING_FRAG_SRC);
      if (program) {
        aPosLoc = gl.getAttribLocation(program, 'a_pos');
        aMetaLoc = gl.getAttribLocation(program, 'a_meta');
        aShadeLoc = gl.getAttribLocation(program, 'a_shade');
        aBlockUVLoc = gl.getAttribLocation(program, 'a_blockUV');
        uMatrixLoc = gl.getUniformLocation(program, 'u_matrix');
        uAtlasTexLoc = gl.getUniformLocation(program, 'u_atlasTex');
        uTileCountLoc = gl.getUniformLocation(program, 'u_tileCount');
        uOpacityLoc = gl.getUniformLocation(program, 'u_opacity');
        uMipLevelLoc = gl.getUniformLocation(program, 'u_mipLevel');
        uFlat2DLoc = gl.getUniformLocation(program, 'u_flat2D');
        uCellStepLoc = gl.getUniformLocation(program, 'u_cellStep');
      }

      vertexBuffer = gl.createBuffer();

      map.on('move', onMove);
      map.on('moveend', onMoveEnd);
      map.on('idle', onIdle);
      map.on('sourcedata', onSourceData);

      scheduleRebuild(0);
    },

    onRemove(_map, gl) {
      map.off('move', onMove);
      map.off('moveend', onMoveEnd);
      map.off('idle', onIdle);
      map.off('sourcedata', onSourceData);

      if (program) {
        gl.deleteProgram(program);
        program = null;
      }
      if (vertexBuffer) {
        gl.deleteBuffer(vertexBuffer);
        vertexBuffer = null;
      }
      if (atlasTex) {
        gl.deleteTexture(atlasTex);
        atlasTex = null;
      }
      atlasReady = false;
      vertexCount = 0;
      glRef = null;
    },

    render(gl, options: CustomRenderMethodInput) {
      if (!program || !vertexBuffer) return;

      if (pendingAtlasData) {
        uploadAtlas(gl, pendingAtlasData);
        pendingAtlasData = null;
      }
      if (pendingMesh) {
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, pendingMesh, gl.DYNAMIC_DRAW);
        vertexCount = pendingMesh.length / FLOATS_PER_VERTEX;
        pendingMesh = null;
      }

      if (!atlasReady || !atlasTex || !visible || !meshActive || vertexCount === 0) return;

      const zoom = map.getZoom();
      const opacity = computeBuildingOpacity(zoom);
      if (opacity <= 0.001) return;

      const mainMatrix = options.defaultProjectionData?.mainMatrix;
      if (!mainMatrix) return;

      // High-precision Float64 origin shift matching voxelGroundLayer
      const x0 = gridMinBx / WORLD_BLOCKS;
      const y0 = gridMinBy / WORLD_BLOCKS;

      const shifted = new Float32Array(16);
      for (let i = 0; i < 12; i++) {
        shifted[i] = mainMatrix[i];
      }
      shifted[12] = mainMatrix[0] * x0 + mainMatrix[4] * y0 + mainMatrix[12];
      shifted[13] = mainMatrix[1] * x0 + mainMatrix[5] * y0 + mainMatrix[13];
      shifted[14] = mainMatrix[2] * x0 + mainMatrix[6] * y0 + mainMatrix[14];
      shifted[15] = mainMatrix[3] * x0 + mainMatrix[7] * y0 + mainMatrix[15];

      const mipLevel = computeBuildingMipLevel(zoom, map.getPitch());

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);

      gl.enableVertexAttribArray(aPosLoc);
      gl.vertexAttribPointer(aPosLoc, 3, gl.FLOAT, false, STRIDE_BYTES, 0);
      gl.enableVertexAttribArray(aMetaLoc);
      gl.vertexAttribPointer(aMetaLoc, 3, gl.FLOAT, false, STRIDE_BYTES, 12);
      gl.enableVertexAttribArray(aShadeLoc);
      gl.vertexAttribPointer(aShadeLoc, 1, gl.FLOAT, false, STRIDE_BYTES, 24);
      gl.enableVertexAttribArray(aBlockUVLoc);
      gl.vertexAttribPointer(aBlockUVLoc, 2, gl.FLOAT, false, STRIDE_BYTES, 28);

      gl.uniformMatrix4fv(uMatrixLoc, false, shifted);
      gl.uniform1f(uTileCountLoc, BUILDING_ATLAS_COUNT);
      gl.uniform1f(uOpacityLoc, opacity);
      gl.uniform1f(uMipLevelLoc, mipLevel);
      gl.uniform1f(uFlat2DLoc, flat2D ? (lowQualityMode ? 2.0 : 1.0) : 0.0);
      gl.uniform1f(uCellStepLoc, gridCellStep);

      gl.activeTexture(gl.TEXTURE0);
      if (atlasTex) {
        gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      }
      gl.uniform1i(uAtlasTexLoc, 0);

      gl.drawArrays(gl.TRIANGLES, 0, vertexCount);

      gl.disableVertexAttribArray(aPosLoc);
      gl.disableVertexAttribArray(aMetaLoc);
      gl.disableVertexAttribArray(aShadeLoc);
      gl.disableVertexAttribArray(aBlockUVLoc);
      gl.depthMask(false);
    },
  };

  const setVisible = (next: boolean): void => {
    if (visible === next) return;
    visible = next;
    scheduleRebuild(0);
    map.triggerRepaint();
  };

  const setWaterDepthEnabled = (enabled: boolean): void => {
    if (waterDepthEnabled === enabled) return;
    waterDepthEnabled = enabled;
    scheduleRebuild(0);
    map.triggerRepaint();
  };

  const setFlat2D = (next: boolean): void => {
    if (flat2D === next) return;
    flat2D = next;
    scheduleRebuild(0);
    map.triggerRepaint();
  };

  const setTerrainElevationEnabled = (enabled: boolean): void => {
    if (terrainElevationEnabled === enabled) return;
    terrainElevationEnabled = enabled;
    scheduleRebuild(0);
    map.triggerRepaint();
  };

  const setLowQualityMode = (enabled: boolean): void => {
    if (lowQualityMode === enabled) return;
    lowQualityMode = enabled;
    scheduleRebuild(0);
    map.triggerRepaint();
  };

  const invalidate = (): void => {
    scheduleRebuild(0);
  };

  const destroy = (): void => {
    destroyed = true;
    if (rebuildTimer !== null) {
      window.clearTimeout(rebuildTimer);
      rebuildTimer = null;
    }
    if (map.getLayer(VOXEL_BUILDING_LAYER_ID)) {
      map.removeLayer(VOXEL_BUILDING_LAYER_ID);
    } else {
      map.off('move', onMove);
      map.off('moveend', onMoveEnd);
      map.off('idle', onIdle);
      map.off('sourcedata', onSourceData);
      if (glRef) {
        if (program) glRef.deleteProgram(program);
        if (vertexBuffer) glRef.deleteBuffer(vertexBuffer);
        if (atlasTex) glRef.deleteTexture(atlasTex);
      }
      glRef = null;
    }
  };

  return {
    layer,
    updateAtlas,
    setVisible,
    setWaterDepthEnabled,
    setFlat2D,
    setTerrainElevationEnabled,
    setLowQualityMode,
    invalidate,
    destroy,
  };
}
