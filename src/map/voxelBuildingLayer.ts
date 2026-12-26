import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import {
  getDefaultBlockTextureUrl,
  type BlockKey,
  type LoadedTexturePack,
} from '../textures/texturePackStore';
import { BUILDING_QUERY_LAYER_ID, loadBlockImageData } from './groundTextures';

export const VOXEL_BUILDING_LAYER_ID = 'cubro-voxel-buildings';

/**
 * 2^25 blocks across Web Mercator [0, 1] — exact same 1m × 1m world grid
 * as `voxelGroundLayer.ts` so buildings align perfectly with ground blocks.
 */
const WORLD_BLOCKS = 33554432;
const MAX_GRID_DIM = 512;
const MIN_BUILDING_ZOOM = 14.5;
const FADE_END_ZOOM = 15.1;
const TILE_PX = 16;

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
];

// Vertex layout: x, y, z, style, isRoof, heightBlocks, shade, bx, by
const FLOATS_PER_VERTEX = 9;
const STRIDE_BYTES = FLOATS_PER_VERTEX * 4;

const BUILDING_VERT_SRC = `
attribute vec3 a_pos;
attribute vec3 a_meta; // x = style (0..3), y = isRoof (0 or 1), z = heightBlocks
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
uniform float u_detailBlend;
varying vec3 v_meta;
varying float v_shade;
varying vec2 v_blockUV;

vec3 styleFallbackColor(float style, float isRoof) {
  if (style < 0.5) {
    // Villager Village house
    return isRoof > 0.5 ? vec3(0.45, 0.33, 0.19) : vec3(0.76, 0.65, 0.46);
  }
  if (style < 1.5) {
    // Modular Brick mid-rise
    return isRoof > 0.5 ? vec3(0.42, 0.44, 0.46) : vec3(0.62, 0.41, 0.35);
  }
  if (style < 2.5) {
    // Modern Concrete & Glass tower
    return isRoof > 0.5 ? vec3(0.28, 0.30, 0.34) : vec3(0.78, 0.84, 0.88);
  }
  // Skyscraper with Glowstone crown
  return isRoof > 0.5 ? vec3(0.22, 0.24, 0.28) : vec3(0.32, 0.36, 0.44);
}

float pickModularTile(float style, float isRoof, float bh, vec2 blk) {
  float u = floor(blk.x);
  float y = floor(blk.y);

  if (style < 0.5) {
    // Style 0: Villager Village house (spruce roof, cobble base, oak_log pillars, glass windows, oak_planks)
    if (isRoof > 0.5) return 2.0;
    if (y < 1.0) return 0.0;
    float mu = mod(u, 4.0);
    if (mu < 0.5) return 3.0;
    if (y >= 1.5 && y < 2.5 && mu >= 1.5 && mu < 2.5) return 7.0;
    return 1.0;
  }

  if (style < 1.5) {
    // Style 1: Modular Brick mid-rise (stone_bricks base & pillars, brick walls, framed glass windows)
    if (isRoof > 0.5) return 9.0;
    if (y < 2.0) return 4.0;
    float mu = mod(u, 4.0);
    if (mu < 0.5) return 4.0;
    if (mod(y, 3.0) >= 1.5 && mu >= 1.5 && mu < 3.5) return 7.0;
    return 5.0;
  }

  if (style < 2.5) {
    // Style 2: Modern Concrete & Glass tower (white_concrete frame grid, deepslate base/roof, glass curtain)
    if (isRoof > 0.5) return 11.0;
    if (y < 2.0) return 11.0;
    if (mod(y, 4.0) < 0.5) return 8.0;
    if (mod(u, 4.0) < 0.5) return 8.0;
    return 7.0;
  }

  // Style 3: Skyscraper (glowstone crown band, black_concrete structural bands, deepslate ribs, glass)
  if (isRoof > 0.5) return 11.0;
  if (y >= bh - 1.5) return 12.0;
  if (y < 3.0) return 10.0;
  if (mod(y, 4.0) < 0.5) return 10.0;
  if (mod(u, 3.0) < 0.5) return 11.0;
  return 7.0;
}

void main() {
  float style = v_meta.x;
  float isRoof = v_meta.y;
  float bh = v_meta.z;

  vec3 baseRgb = styleFallbackColor(style, isRoof);
  vec3 rgb = baseRgb;

  if (u_detailBlend > 0.001) {
    float tileId = pickModularTile(style, isRoof, bh, v_blockUV);
    float tx = clamp(fract(v_blockUV.x), 0.01, 0.99);
    float ty = clamp(isRoof > 0.5 ? fract(v_blockUV.y) : 1.0 - fract(v_blockUV.y), 0.01, 0.99);
    vec2 atlasUV = vec2((tileId + tx) / u_tileCount, ty);
    vec4 texColor = texture2D(u_atlasTex, atlasUV);

    // Slight warm tint on glass blocks so windows read clearly over concrete/planks
    vec3 blockRgb = texColor.rgb;
    if (abs(tileId - 7.0) < 0.5) {
      blockRgb = mix(vec3(0.46, 0.72, 0.88), texColor.rgb, 0.75);
    }

    rgb = mix(baseRgb, blockRgb, u_detailBlend);
  }

  // Subtle glowstone crown self-illumination on skyscrapers
  float shade = v_shade;
  if (u_detailBlend > 0.001 && style >= 2.5 && isRoof < 0.5 && floor(v_blockUV.y) >= bh - 1.5) {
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

function pickBuildingStyle(heightBlocks: number): number {
  if (heightBlocks <= 8) return 0; // Villager Village house
  if (heightBlocks <= 20) return 1; // Modular Brick mid-rise
  if (heightBlocks <= 40) return 2; // Modern Concrete/Glass tower
  return 3; // Skyscraper with Glowstone crown
}

function computeBuildingOpacity(zoom: number): number {
  if (zoom <= MIN_BUILDING_ZOOM) return 0;
  if (zoom >= FADE_END_ZOOM) return 1;
  return (zoom - MIN_BUILDING_ZOOM) / (FADE_END_ZOOM - MIN_BUILDING_ZOOM);
}

function computeBuildingDetailBlend(zoom: number): number {
  if (zoom <= 14.8) return 0;
  if (zoom >= 15.8) return 1;
  return (zoom - 14.8) / (15.8 - 14.8);
}

function extractBuildingHeight(props: Record<string, unknown>): number {
  let raw = Number(props.render_height ?? props.height);
  if (!Number.isFinite(raw) || raw <= 0) {
    const levels = Number(props.levels ?? props['building:levels']);
    raw = Number.isFinite(levels) && levels > 0 ? levels * 3.5 : 10;
  }
  return Math.max(3, Math.min(80, Math.round(raw)));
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
  heightGrid: Uint8Array,
  w: number,
  h: number,
  cellStep: number,
  waterDepthEnabled: boolean,
  flat2D: boolean,
): Float32Array {
  const stepM = cellStep / WORLD_BLOCKS;
  const invWorld = 1 / WORLD_BLOCKS;
  const zBase = waterDepthEnabled ? invWorld : 0;
  const out: number[] = [];

  for (let cy = 0; cy < h; cy++) {
    const rowOff = cy * w;
    for (let cx = 0; cx < w; cx++) {
      const bh = heightGrid[rowOff + cx];
      if (bh === 0) continue;

      const style = pickBuildingStyle(bh);
      const x0 = cx * stepM;
      const x1 = (cx + 1) * stepM;
      const y0 = cy * stepM;
      const y1 = (cy + 1) * stepM;
      const zTop = flat2D ? 0.000001 : zBase + bh * invWorld;

      const u0 = cx * cellStep;
      const u1 = (cx + 1) * cellStep;
      const v0 = cy * cellStep;
      const v1 = (cy + 1) * cellStep;

      // Top roof face (isRoof = 1, brightest)
      pushQuad(
        out,
        x0, y0, zTop, u0, v0,
        x1, y0, zTop, u1, v0,
        x1, y1, zTop, u1, v1,
        x0, y1, zTop, u0, v1,
        style, 1, bh, 1.0,
      );

      if (flat2D) continue;

      // North face (neighbor cy - 1)
      const nH = cy > 0 ? heightGrid[rowOff - w + cx] : 0;
      if (bh > nH) {
        const zBot = zBase + nH * invWorld;
        pushQuad(
          out,
          x0, y0, zTop, u0, bh,
          x1, y0, zTop, u1, bh,
          x1, y0, zBot, u1, nH,
          x0, y0, zBot, u0, nH,
          style, 0, bh, 0.86,
        );
      }

      // South face (neighbor cy + 1)
      const sH = cy + 1 < h ? heightGrid[rowOff + w + cx] : 0;
      if (bh > sH) {
        const zBot = zBase + sH * invWorld;
        pushQuad(
          out,
          x0, y1, zTop, u0, bh,
          x1, y1, zTop, u1, bh,
          x1, y1, zBot, u1, sH,
          x0, y1, zBot, u0, sH,
          style, 0, bh, 0.86,
        );
      }

      // West face (neighbor cx - 1)
      const wH = cx > 0 ? heightGrid[rowOff + cx - 1] : 0;
      if (bh > wH) {
        const zBot = zBase + wH * invWorld;
        pushQuad(
          out,
          x0, y0, zTop, v0, bh,
          x0, y1, zTop, v1, bh,
          x0, y1, zBot, v1, wH,
          x0, y0, zBot, v0, wH,
          style, 0, bh, 0.72,
        );
      }

      // East face (neighbor cx + 1)
      const eH = cx + 1 < w ? heightGrid[rowOff + cx + 1] : 0;
      if (bh > eH) {
        const zBot = zBase + eH * invWorld;
        pushQuad(
          out,
          x1, y0, zTop, v0, bh,
          x1, y1, zTop, v1, bh,
          x1, y1, zBot, v1, eH,
          x1, y0, zBot, v0, eH,
          style, 0, bh, 0.72,
        );
      }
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
  let uDetailBlendLoc: WebGLUniformLocation | null = null;

  let atlasReady = false;
  let pendingAtlasData: Uint8Array | null = null;

  let visible = true;
  let waterDepthEnabled = true;
  let flat2D = false;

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
      BUILDING_ATLAS_COUNT * TILE_PX,
      TILE_PX,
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
    const atlasWidth = BUILDING_ATLAS_COUNT * TILE_PX;
    const buffer = new Uint8Array(atlasWidth * TILE_PX * 4);

    await Promise.all(
      BUILDING_ATLAS_KEYS.map(async (key, tileIdx) => {
        let imgData: ImageData | null = null;
        const primaryUrl = customPack?.textures[key] ?? getDefaultBlockTextureUrl(key);
        try {
          imgData = await loadBlockImageData(primaryUrl, TILE_PX);
        } catch {
          if (customPack?.textures[key]) {
            try {
              imgData = await loadBlockImageData(getDefaultBlockTextureUrl(key), TILE_PX);
            } catch {
              imgData = null;
            }
          }
        }

        if (!imgData) {
          const [r, g, b] = ATLAS_FALLBACK_RGB[tileIdx] ?? [160, 160, 160];
          for (let y = 0; y < TILE_PX; y++) {
            for (let x = 0; x < TILE_PX; x++) {
              const dst = (y * atlasWidth + (tileIdx * TILE_PX + x)) * 4;
              buffer[dst] = r;
              buffer[dst + 1] = g;
              buffer[dst + 2] = b;
              buffer[dst + 3] = 255;
            }
          }
          return;
        }

        const src = imgData.data;
        for (let y = 0; y < TILE_PX; y++) {
          for (let x = 0; x < TILE_PX; x++) {
            const sIdx = (y * TILE_PX + x) * 4;
            const dIdx = (y * atlasWidth + (tileIdx * TILE_PX + x)) * 4;
            buffer[dIdx] = src[sIdx];
            buffer[dIdx + 1] = src[sIdx + 1];
            buffer[dIdx + 2] = src[sIdx + 2];
            buffer[dIdx + 3] = src[sIdx + 3];
          }
        }
      }),
    );

    if (destroyed) return;
    pendingAtlasData = buffer;
    map.triggerRepaint();
  };

  const isViewportInsideGrid = (): boolean => {
    if (!meshActive) return false;
    const zoom = map.getZoom();
    if (zoom < MIN_BUILDING_ZOOM) return false;
    const desiredStep = zoom >= 15.6 ? 1 : 2;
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

    const baseStep = zoom >= 15.6 ? 1 : 2;
    let cellStep = baseStep;

    const bounds = map.getBounds();
    const [viewMinBx, viewMinBy] = lngLatToBlock(bounds.getWest(), bounds.getNorth());
    const [viewMaxBx, viewMaxBy] = lngLatToBlock(bounds.getEast(), bounds.getSouth());

    const padX = Math.max(cellStep * 8, (viewMaxBx - viewMinBx) * 0.25);
    const padY = Math.max(cellStep * 8, (viewMaxBy - viewMinBy) * 0.25);

    const rawMinBx = Math.max(0, viewMinBx - padX);
    const rawMinBy = Math.max(0, viewMinBy - padY);
    const rawMaxBx = Math.min(WORLD_BLOCKS, viewMaxBx + padX);
    const rawMaxBy = Math.min(WORLD_BLOCKS, viewMaxBy + padY);

    const maxCellStep = 16;
    while (
      cellStep < maxCellStep &&
      (Math.ceil((rawMaxBx - rawMinBx) / cellStep) > MAX_GRID_DIM ||
        Math.ceil((rawMaxBy - rawMinBy) / cellStep) > MAX_GRID_DIM)
    ) {
      cellStep *= 2;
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
      let list = buckets.get(heightBlocks);
      if (!list) {
        list = [];
        buckets.set(heightBlocks, list);
      }
      list.push(f);
    }

    const heightGrid = new Uint8Array(w * h);
    offscreenCtx.imageSmoothingEnabled = false;
    const sortedHeights = Array.from(buckets.keys()).sort((a, b) => a - b);

    for (const heightBlocks of sortedHeights) {
      const list = buckets.get(heightBlocks);
      if (!list || list.length === 0) continue;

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
        }
      }
    }

    const mesh = buildBuildingMesh(heightGrid, w, h, cellStep, waterDepthEnabled, flat2D);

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
      scheduleRebuild(32);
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
        uDetailBlendLoc = gl.getUniformLocation(program, 'u_detailBlend');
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

      if (!visible || !meshActive || vertexCount === 0) return;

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

      const detailBlend = atlasReady && atlasTex ? computeBuildingDetailBlend(zoom) : 0;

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
      gl.uniform1f(uDetailBlendLoc, detailBlend);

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

  return { layer, updateAtlas, setVisible, setWaterDepthEnabled, setFlat2D, invalidate, destroy };
}
