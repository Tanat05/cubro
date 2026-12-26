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
import {
  GROUND_QUERY_LAYER_IDS,
  ROAD_QUERY_LAYER_ID,
  loadBlockImageData,
} from './groundTextures';

export const VOXEL_GROUND_LAYER_ID = 'cubro-voxel-ground';

/**
 * 2^25 blocks across Web Mercator [0, 1].
 * At Seoul's latitude (37.5665°), 1 block ≈ 0.946m (~1m × 1m Minecraft block).
 */
const WORLD_BLOCKS = 33554432;
const MAX_GRID_DIM = 768;
const TILE_PX = 16;

const ID_GRASS = 0;
const ID_OAK_LEAVES = 1;
const ID_WATER = 2;
const ID_SAND = 3;
const ID_SNOW = 4;
const ID_DIRT_PATH = 5;
const ID_STONE = 6;
const ID_COBBLESTONE = 7;
const ID_GRAY_CONCRETE = 8;

const ATLAS_GRASS_SIDE = 9;
const ATLAS_DIRT_PATH_SIDE = 10;
const ID_ROAD_ASPHALT = 11;

const ATLAS_KEYS: readonly BlockKey[] = [
  'grass_block_top', // 0
  'oak_leaves', // 1
  'water_still', // 2
  'sand', // 3
  'snow', // 4
  'dirt_path_top', // 5
  'stone', // 6
  'cobblestone', // 7
  'gray_concrete', // 8
  'grass_block_side', // 9
  'dirt_path_side', // 10
  'black_concrete', // 11
];

const ATLAS_COUNT = ATLAS_KEYS.length;

/** Fallback solid colors if an individual texture PNG fails to load. */
const ATLAS_FALLBACK_RGB: readonly (readonly [number, number, number])[] = [
  [120, 176, 62], // grass_block_top
  [59, 110, 36], // oak_leaves
  [47, 99, 224], // water_still
  [219, 211, 160], // sand
  [242, 247, 249], // snow
  [163, 137, 78], // dirt_path_top
  [158, 161, 158], // stone
  [145, 148, 150], // cobblestone
  [110, 113, 117], // gray_concrete
  [134, 96, 67], // grass_block_side
  [134, 96, 67], // dirt_path_side
  [34, 36, 42], // black_concrete
];

/** Side texture index in ATLAS_KEYS for vertical shoreline walls. */
const SIDE_TILE_FOR_BLOCK: readonly number[] = [
  ATLAS_GRASS_SIDE, // 0: grass_block_top → grass_block_side
  ID_OAK_LEAVES, // 1: oak_leaves
  ID_WATER, // 2: water_still (unused)
  ID_SAND, // 3: sand
  ID_SNOW, // 4: snow
  ATLAS_DIRT_PATH_SIDE, // 5: dirt_path_top → dirt_path_side
  ID_STONE, // 6: stone
  ID_COBBLESTONE, // 7: cobblestone
  ID_GRAY_CONCRETE, // 8: gray_concrete
  ATLAS_GRASS_SIDE, // 9
  ATLAS_DIRT_PATH_SIDE, // 10
  ID_ROAD_ASPHALT, // 11: black_concrete
];

const GROUND_VERT_SRC = `
attribute vec2 a_uv;
uniform mat4 u_matrix;
uniform vec2 u_span;
uniform vec2 u_gridBlocks;
uniform float u_zOffset;
varying vec2 v_localBlock;

void main() {
  vec2 pos = a_uv * u_span;
  gl_Position = u_matrix * vec4(pos, u_zOffset, 1.0);
  v_localBlock = a_uv * u_gridBlocks;
}
`;

const GROUND_FRAG_SRC = `
precision highp float;
uniform sampler2D u_gridTex;
uniform sampler2D u_atlasTex;
uniform vec2 u_gridSize;
uniform float u_cellStep;
uniform float u_blockCount;
uniform float u_opacity;
uniform float u_passMode; // 0.0 = land only, 1.0 = water only
uniform float u_detailBlend; // 0.0 = Minecraft filled_map palette, 1.0 = 16px block textures
uniform vec2 u_gridParity; // Global cell origin parity (0 or 1) to lock checkerboard to world coords
varying vec2 v_localBlock;

vec3 minecraftMapColor(float blockId, vec2 cellIdx, vec2 gridParity) {
  float checker = mod(cellIdx.x + cellIdx.y + gridParity.x + gridParity.y, 2.0);
  if (blockId < 0.5) return vec3(0.498, 0.698, 0.220) * (checker > 0.5 ? 1.0 : 0.96); // grass #7fb238
  if (blockId < 1.5) return vec3(0.000, 0.486, 0.000) * (checker > 0.5 ? 1.0 : 0.93); // oak_leaves #007c00
  if (blockId < 2.5) return vec3(0.251, 0.251, 1.000) * (checker > 0.5 ? 1.0 : 0.94); // water #4040ff
  if (blockId < 3.5) return vec3(0.969, 0.914, 0.639) * (checker > 0.5 ? 1.0 : 0.97); // sand #f7e9a3
  if (blockId < 4.5) return vec3(1.000, 1.000, 1.000) * (checker > 0.5 ? 1.0 : 0.96); // snow #ffffff
  if (blockId < 5.5) return vec3(0.592, 0.427, 0.302) * (checker > 0.5 ? 1.0 : 0.95); // dirt_path #976d4d
  if (blockId < 6.5) return vec3(0.439, 0.439, 0.439) * (checker > 0.5 ? 1.0 : 0.95); // stone #707070
  if (blockId < 7.5) return vec3(0.392, 0.392, 0.392) * (checker > 0.5 ? 1.0 : 0.95); // cobblestone #646464
  if (blockId < 10.5) return vec3(0.298, 0.298, 0.298) * (checker > 0.5 ? 1.0 : 0.94); // gray_concrete #4c4c4c
  return vec3(0.180, 0.190, 0.220) * (checker > 0.5 ? 1.0 : 0.94); // black_concrete asphalt road
}

void main() {
  vec2 cellIdx = floor(v_localBlock / u_cellStep);
  vec2 clampedIdx = clamp(cellIdx, vec2(0.0), u_gridSize - vec2(1.0));
  vec2 gridUV = (clampedIdx + 0.5) / u_gridSize;
  float blockId = floor(texture2D(u_gridTex, gridUV).r * 255.0 + 0.5);

  bool isWater = abs(blockId - 2.0) < 0.5;
  if (u_passMode < 0.5 && isWater) discard;
  if (u_passMode >= 0.5 && !isWater) discard;

  vec3 mapColor = minecraftMapColor(blockId, clampedIdx, u_gridParity);
  vec3 rgb = mapColor;

  if (u_detailBlend > 0.001) {
    // World-locked 1m × 1m UV — never locked to screen pixels
    vec2 blockUV = fract(v_localBlock);
    vec2 tileUV = clamp(blockUV, vec2(0.01), vec2(0.99));
    vec2 atlasUV = vec2((blockId + tileUV.x) / u_blockCount, tileUV.y);
    vec4 texColor = texture2D(u_atlasTex, atlasUV);
    vec3 blockRgb = isWater ? texColor.rgb * 0.96 : texColor.rgb;
    rgb = mix(mapColor, blockRgb, u_detailBlend);
  }

  // Premultiplied alpha to match MapLibre's default blend mode
  gl_FragColor = vec4(rgb * u_opacity, u_opacity);
}
`;

const WALL_VERT_SRC = `
attribute vec3 a_pos;
attribute vec2 a_uv;
attribute float a_tile;
attribute float a_shade;
uniform mat4 u_matrix;
varying vec2 v_uv;
varying float v_tile;
varying float v_shade;

void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  v_uv = a_uv;
  v_tile = a_tile;
  v_shade = a_shade;
}
`;

const WALL_FRAG_SRC = `
precision highp float;
uniform sampler2D u_atlasTex;
uniform float u_blockCount;
uniform float u_cellStep;
uniform float u_opacity;
varying vec2 v_uv;
varying float v_tile;
varying float v_shade;

void main() {
  float tileU = u_cellStep <= 1.01
    ? clamp(v_uv.x, 0.01, 0.99)
    : clamp(fract(v_uv.x * u_cellStep), 0.01, 0.99);
  float tileV = clamp(v_uv.y, 0.01, 0.99);
  vec2 atlasUV = vec2((v_tile + tileU) / u_blockCount, tileV);
  vec4 texColor = texture2D(u_atlasTex, atlasUV);
  vec3 rgb = texColor.rgb * v_shade;
  gl_FragColor = vec4(rgb * u_opacity, u_opacity);
}
`;

const WALL_FLOATS_PER_VERTEX = 7; // x, y, z, u, v, tile, shade
const WALL_STRIDE = WALL_FLOATS_PER_VERTEX * 4;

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

function pickCellStep(zoom: number): number {
  if (zoom >= 14.8) return 1; // Exact 1m × 1m blocks in close-up view
  // Keep each Minecraft filled_map pixel roughly ~4 CSS px regardless of zoom-out level
  return Math.pow(2, Math.max(0, Math.round(18 - zoom)));
}

function computeOpacity(_zoom: number): number {
  return 1.0;
}

/**
 * Smoothly transitions from Minecraft `filled_map` flat pixel palette (zoom <= 14.8)
 * to crisp 16×16 world-locked block textures (zoom >= 16.0) to prevent moiré noise.
 */
function computeDetailBlend(zoom: number): number {
  if (zoom <= 14.8) return 0;
  if (zoom >= 16.0) return 1;
  return (zoom - 14.8) / (16.0 - 14.8);
}

function urbanBlockId(cls: string): number {
  if (cls === 'industrial' || cls === 'railway') return ID_GRAY_CONCRETE;
  if (cls === 'commercial' || cls === 'retail') return ID_COBBLESTONE;
  return ID_STONE;
}

function landcoverBlockId(cls: string): number {
  if (cls === 'wood') return ID_OAK_LEAVES;
  if (cls === 'sand') return ID_SAND;
  if (cls === 'ice' || cls === 'snow') return ID_SNOW;
  if (cls === 'farmland') return ID_DIRT_PATH;
  if (cls === 'rock') return ID_COBBLESTONE;
  return ID_GRASS;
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

function strokeLineCoords(
  ctx: CanvasRenderingContext2D,
  line: number[][],
  minBx: number,
  minBy: number,
  cellStep: number,
): void {
  if (!line || line.length < 2) return;
  ctx.beginPath();
  for (let i = 0; i < line.length; i++) {
    const [bx, by] = lngLatToBlock(line[i][0], line[i][1]);
    const px = (bx - minBx) / cellStep;
    const py = (by - minBy) / cellStep;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.stroke();
}

function pushWallQuad(
  out: number[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  zTop: number,
  zBot: number,
  tile: number,
  shade: number,
): void {
  // Triangle 1: top-left, bottom-left, top-right
  out.push(x0, y0, zTop, 0, 0, tile, shade);
  out.push(x0, y0, zBot, 0, 1, tile, shade);
  out.push(x1, y1, zTop, 1, 0, tile, shade);
  // Triangle 2: top-right, bottom-left, bottom-right
  out.push(x1, y1, zTop, 1, 0, tile, shade);
  out.push(x0, y0, zBot, 0, 1, tile, shade);
  out.push(x1, y1, zBot, 1, 1, tile, shade);
}

function buildShorelineWallVertices(
  gridIds: Uint8Array,
  w: number,
  h: number,
  cellStep: number,
): Float32Array {
  const stepM = cellStep / WORLD_BLOCKS;
  const zTop = 1 / WORLD_BLOCKS;
  const zBot = 0;
  const out: number[] = [];

  for (let cy = 0; cy < h; cy++) {
    const rowOff = cy * w;
    for (let cx = 0; cx < w; cx++) {
      const id = gridIds[rowOff + cx];
      if (id === ID_WATER) continue;

      const tile = SIDE_TILE_FOR_BLOCK[id] ?? ATLAS_GRASS_SIDE;
      const x0 = cx * stepM;
      const x1 = (cx + 1) * stepM;
      const y0 = cy * stepM;
      const y1 = (cy + 1) * stepM;

      // North face (neighbor cy - 1 is water)
      if (cy > 0 && gridIds[rowOff - w + cx] === ID_WATER) {
        pushWallQuad(out, x0, y0, x1, y0, zTop, zBot, tile, 0.86);
      }
      // South face (neighbor cy + 1 is water)
      if (cy + 1 < h && gridIds[rowOff + w + cx] === ID_WATER) {
        pushWallQuad(out, x0, y1, x1, y1, zTop, zBot, tile, 0.86);
      }
      // West face (neighbor cx - 1 is water)
      if (cx > 0 && gridIds[rowOff + cx - 1] === ID_WATER) {
        pushWallQuad(out, x0, y0, x0, y1, zTop, zBot, tile, 0.74);
      }
      // East face (neighbor cx + 1 is water)
      if (cx + 1 < w && gridIds[rowOff + cx + 1] === ID_WATER) {
        pushWallQuad(out, x1, y0, x1, y1, zTop, zBot, tile, 0.74);
      }
    }
  }

  return new Float32Array(out);
}

export interface VoxelGroundController {
  layer: CustomLayerInterface;
  updateAtlas: (customPack: LoadedTexturePack | null) => Promise<void>;
  setWaterDepthEnabled: (enabled: boolean) => void;
  setBlockRoadsEnabled: (enabled: boolean) => void;
  invalidate: () => void;
  destroy: () => void;
}

export function createVoxelGroundLayer(map: MapLibreMap): VoxelGroundController {
  let glRef: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  let groundProgram: WebGLProgram | null = null;
  let wallProgram: WebGLProgram | null = null;
  let quadBuffer: WebGLBuffer | null = null;
  let wallBuffer: WebGLBuffer | null = null;
  let atlasTex: WebGLTexture | null = null;
  let gridTex: WebGLTexture | null = null;

  // Ground shader locations
  let gAUvLoc = -1;
  let gUMatrixLoc: WebGLUniformLocation | null = null;
  let gUSpanLoc: WebGLUniformLocation | null = null;
  let gUGridBlocksLoc: WebGLUniformLocation | null = null;
  let gUZOffsetLoc: WebGLUniformLocation | null = null;
  let gUGridTexLoc: WebGLUniformLocation | null = null;
  let gUAtlasTexLoc: WebGLUniformLocation | null = null;
  let gUGridSizeLoc: WebGLUniformLocation | null = null;
  let gUCellStepLoc: WebGLUniformLocation | null = null;
  let gUBlockCountLoc: WebGLUniformLocation | null = null;
  let gUOpacityLoc: WebGLUniformLocation | null = null;
  let gUPassModeLoc: WebGLUniformLocation | null = null;
  let gUDetailBlendLoc: WebGLUniformLocation | null = null;
  let gUGridParityLoc: WebGLUniformLocation | null = null;

  // Wall shader locations
  let wAPosLoc = -1;
  let wAUvLoc = -1;
  let wATileLoc = -1;
  let wAShadeLoc = -1;
  let wUMatrixLoc: WebGLUniformLocation | null = null;
  let wUAtlasTexLoc: WebGLUniformLocation | null = null;
  let wUBlockCountLoc: WebGLUniformLocation | null = null;
  let wUCellStepLoc: WebGLUniformLocation | null = null;
  let wUOpacityLoc: WebGLUniformLocation | null = null;

  let atlasReady = false;
  let pendingAtlasData: Uint8Array | null = null;
  let waterDepthEnabled = true;
  let blockRoadsEnabled = false;

  let gridActive = false;
  let gridMinBx = 0;
  let gridMinBy = 0;
  let gridW = 0;
  let gridH = 0;
  let gridCellStep = 1;
  let gridBaseStep = 1;
  let wallVertexCount = 0;

  let pendingGridData: {
    data: Uint8Array;
    w: number;
    h: number;
    wallVerts: Float32Array;
  } | null = null;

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
      ATLAS_COUNT * TILE_PX,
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

  const uploadGridAndWalls = (
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    data: Uint8Array,
    w: number,
    h: number,
    wallVerts: Float32Array,
  ) => {
    if (!gridTex) {
      gridTex = gl.createTexture();
    }
    if (gridTex) {
      gl.bindTexture(gl.TEXTURE_2D, gridTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }

    if (!wallBuffer) {
      wallBuffer = gl.createBuffer();
    }
    if (wallBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, wallBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, wallVerts, gl.DYNAMIC_DRAW);
      wallVertexCount = wallVerts.length / WALL_FLOATS_PER_VERTEX;
    } else {
      wallVertexCount = 0;
    }
  };

  const updateAtlas = async (customPack: LoadedTexturePack | null): Promise<void> => {
    const atlasWidth = ATLAS_COUNT * TILE_PX;
    const buffer = new Uint8Array(atlasWidth * TILE_PX * 4);

    await Promise.all(
      ATLAS_KEYS.map(async (key, tileIdx) => {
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
          const [r, g, b] = ATLAS_FALLBACK_RGB[tileIdx] ?? [120, 176, 62];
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
    if (!gridActive) return false;
    const zoom = map.getZoom();
    const desiredStep = pickCellStep(zoom);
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
    const baseStep = pickCellStep(zoom);
    let cellStep = baseStep;

    const bounds = map.getBounds();
    const [viewMinBx, viewMinBy] = lngLatToBlock(bounds.getWest(), bounds.getNorth());
    const [viewMaxBx, viewMaxBy] = lngLatToBlock(bounds.getEast(), bounds.getSouth());

    const padX = Math.max(cellStep * 8, (viewMaxBx - viewMinBx) * 0.3);
    const padY = Math.max(cellStep * 8, (viewMaxBy - viewMinBy) * 0.3);

    const rawMinBx = Math.max(0, viewMinBx - padX);
    const rawMinBy = Math.max(0, viewMinBy - padY);
    const rawMaxBx = Math.min(WORLD_BLOCKS, viewMaxBx + padX);
    const rawMaxBy = Math.min(WORLD_BLOCKS, viewMaxBy + padY);

    // Guarantee full-viewport coverage by doubling cellStep (power of 2) until it fits MAX_GRID_DIM
    const maxCellStep = WORLD_BLOCKS / 64;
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

    offscreenCtx.imageSmoothingEnabled = false;
    const gridIds = new Uint8Array(w * h);
    gridIds.fill(ID_GRASS);

    // Per-block alpha mask stamping: zero RGB anti-aliasing bleed between block types
    const stampMask = (blockId: number, drawFn: (ctx: CanvasRenderingContext2D) => void) => {
      offscreenCtx.clearRect(0, 0, w, h);
      offscreenCtx.fillStyle = '#ffffff';
      offscreenCtx.strokeStyle = '#ffffff';
      drawFn(offscreenCtx);
      const pixels = offscreenCtx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < w * h; i++) {
        if (pixels[i * 4 + 3] >= 128) {
          gridIds[i] = blockId;
        }
      }
    };

    const activeLayers = GROUND_QUERY_LAYER_IDS.filter((id) => Boolean(map.getLayer(id)));
    if (activeLayers.length > 0) {
      const features = map.queryRenderedFeatures({ layers: activeLayers });

      type QueriedFeature = (typeof features)[number];
      const byLayer = new Map<string, QueriedFeature[]>();
      for (const id of GROUND_QUERY_LAYER_IDS) {
        byLayer.set(id, []);
      }
      for (const f of features) {
        const list = byLayer.get(f.layer.id);
        if (list) list.push(f);
      }

      const drawPolygonGroup = (ctx: CanvasRenderingContext2D, list: QueriedFeature[]) => {
        for (const f of list) {
          const geom = f.geometry;
          if (!geom) continue;
          if (geom.type === 'Polygon') {
            drawPolygonCoords(ctx, geom.coordinates as number[][][], minBx, minBy, cellStep);
          } else if (geom.type === 'MultiPolygon') {
            const polys = geom.coordinates as number[][][][];
            for (let p = 0; p < polys.length; p++) {
              drawPolygonCoords(ctx, polys[p], minBx, minBy, cellStep);
            }
          }
        }
      };

      const stampSplitByClass = (
        layerId: string,
        pickId: (cls: string) => number,
        order: readonly number[],
      ) => {
        const list = byLayer.get(layerId);
        if (!list || list.length === 0) return;
        const grouped = new Map<number, QueriedFeature[]>();
        for (const f of list) {
          const props = (f.properties ?? {}) as Record<string, unknown>;
          const cls = typeof props.class === 'string' ? props.class : '';
          const blockId = pickId(cls);
          let bucket = grouped.get(blockId);
          if (!bucket) {
            bucket = [];
            grouped.set(blockId, bucket);
          }
          bucket.push(f);
        }
        for (const blockId of order) {
          const bucket = grouped.get(blockId);
          if (bucket && bucket.length > 0) {
            stampMask(blockId, (ctx) => drawPolygonGroup(ctx, bucket));
          }
        }
      };

      // Priority order (bottom → top): urban → farmland → park → landcover → water → waterway
      stampSplitByClass(
        'cubro-ground-urban-color',
        urbanBlockId,
        [ID_STONE, ID_COBBLESTONE, ID_GRAY_CONCRETE],
      );

      const farmlands = byLayer.get('cubro-ground-farmland-color');
      if (farmlands && farmlands.length > 0) {
        stampMask(ID_DIRT_PATH, (ctx) => drawPolygonGroup(ctx, farmlands));
      }

      const parks = byLayer.get('cubro-ground-park-color');
      if (parks && parks.length > 0) {
        stampMask(ID_GRASS, (ctx) => drawPolygonGroup(ctx, parks));
      }

      stampSplitByClass(
        'cubro-ground-landcover-color',
        landcoverBlockId,
        [ID_GRASS, ID_OAK_LEAVES, ID_SAND, ID_SNOW, ID_DIRT_PATH, ID_COBBLESTONE],
      );

      const waters = byLayer.get('cubro-ground-water-color');
      if (waters && waters.length > 0) {
        stampMask(ID_WATER, (ctx) => drawPolygonGroup(ctx, waters));
      }

      const waterways = byLayer.get('cubro-ground-waterway-line');
      if (waterways && waterways.length > 0) {
        stampMask(ID_WATER, (ctx) => {
          ctx.lineWidth = Math.max(1, Math.round(3 / cellStep));
          ctx.lineJoin = 'miter';
          ctx.lineCap = 'square';
          for (const f of waterways) {
            const geom = f.geometry;
            if (!geom) continue;
            if (geom.type === 'LineString') {
              strokeLineCoords(ctx, geom.coordinates as number[][], minBx, minBy, cellStep);
            } else if (geom.type === 'MultiLineString') {
              const lines = geom.coordinates as number[][][];
              for (let l = 0; l < lines.length; l++) {
                strokeLineCoords(ctx, lines[l], minBx, minBy, cellStep);
              }
            }
          }
        });
      }
    }

    // Optional Minecraft block roads (stamped AFTER water so bridges cross cleanly over rivers)
    if (blockRoadsEnabled && map.getLayer(ROAD_QUERY_LAYER_ID)) {
      const roadFeatures = map.queryRenderedFeatures({ layers: [ROAD_QUERY_LAYER_ID] });
      type RoadFeature = (typeof roadFeatures)[number];
      const tiers: Array<{ blockId: number; width: number; features: RoadFeature[] }> = [
        { blockId: ID_DIRT_PATH, width: Math.max(1, Math.round(2 / cellStep)), features: [] },
        { blockId: ID_COBBLESTONE, width: Math.max(1, Math.round(5 / cellStep)), features: [] },
        { blockId: ID_GRAY_CONCRETE, width: Math.max(2, Math.round(8 / cellStep)), features: [] },
        { blockId: ID_ROAD_ASPHALT, width: Math.max(2, Math.round(12 / cellStep)), features: [] },
      ];

      for (const f of roadFeatures) {
        const geom = f.geometry;
        if (!geom || (geom.type !== 'LineString' && geom.type !== 'MultiLineString')) continue;
        const props = (f.properties ?? {}) as Record<string, unknown>;
        const cls = typeof props.class === 'string' ? props.class : '';
        if (cls === 'path' || cls === 'footway' || cls === 'pedestrian' || cls === 'track' || cls === 'steps') {
          tiers[0].features.push(f);
        } else if (cls === 'minor' || cls === 'service' || cls === 'residential' || cls === 'unclassified') {
          tiers[1].features.push(f);
        } else if (cls === 'tertiary' || cls === 'secondary') {
          tiers[2].features.push(f);
        } else if (cls === 'primary' || cls === 'trunk' || cls === 'motorway') {
          tiers[3].features.push(f);
        }
      }

      for (const tier of tiers) {
        if (tier.features.length === 0) continue;
        stampMask(tier.blockId, (ctx) => {
          ctx.lineWidth = tier.width;
          ctx.lineJoin = 'miter';
          ctx.lineCap = 'square';
          for (const f of tier.features) {
            const geom = f.geometry;
            if (!geom) continue;
            if (geom.type === 'LineString') {
              strokeLineCoords(ctx, geom.coordinates as number[][], minBx, minBy, cellStep);
            } else if (geom.type === 'MultiLineString') {
              const lines = geom.coordinates as number[][][];
              for (let l = 0; l < lines.length; l++) {
                strokeLineCoords(ctx, lines[l], minBx, minBy, cellStep);
              }
            }
          }
        });
      }
    }

    const gridData = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const pIdx = i * 4;
      gridData[pIdx] = gridIds[i];
      gridData[pIdx + 1] = 0;
      gridData[pIdx + 2] = 0;
      gridData[pIdx + 3] = 255;
    }

    const wallVerts =
      waterDepthEnabled && zoom >= 14.5
        ? buildShorelineWallVertices(gridIds, w, h, cellStep)
        : new Float32Array(0);

    gridMinBx = minBx;
    gridMinBy = minBy;
    gridW = w;
    gridH = h;
    gridCellStep = cellStep;
    gridBaseStep = baseStep;
    gridActive = true;
    pendingGridData = { data: gridData, w, h, wallVerts };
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
      scheduleRebuild(16);
    }
  };
  const onMoveEnd = () => scheduleRebuild(40);
  const onIdle = () => scheduleRebuild(100);
  const onSourceData = (e: { isSourceLoaded?: boolean }) => {
    if (e.isSourceLoaded) {
      scheduleRebuild(120);
    }
  };

  const layer: CustomLayerInterface = {
    id: VOXEL_GROUND_LAYER_ID,
    type: 'custom',
    renderingMode: '3d',

    onAdd(_map, gl) {
      glRef = gl;

      groundProgram = linkProgram(gl, GROUND_VERT_SRC, GROUND_FRAG_SRC);
      if (groundProgram) {
        gAUvLoc = gl.getAttribLocation(groundProgram, 'a_uv');
        gUMatrixLoc = gl.getUniformLocation(groundProgram, 'u_matrix');
        gUSpanLoc = gl.getUniformLocation(groundProgram, 'u_span');
        gUGridBlocksLoc = gl.getUniformLocation(groundProgram, 'u_gridBlocks');
        gUZOffsetLoc = gl.getUniformLocation(groundProgram, 'u_zOffset');
        gUGridTexLoc = gl.getUniformLocation(groundProgram, 'u_gridTex');
        gUAtlasTexLoc = gl.getUniformLocation(groundProgram, 'u_atlasTex');
        gUGridSizeLoc = gl.getUniformLocation(groundProgram, 'u_gridSize');
        gUCellStepLoc = gl.getUniformLocation(groundProgram, 'u_cellStep');
        gUBlockCountLoc = gl.getUniformLocation(groundProgram, 'u_blockCount');
        gUOpacityLoc = gl.getUniformLocation(groundProgram, 'u_opacity');
        gUPassModeLoc = gl.getUniformLocation(groundProgram, 'u_passMode');
        gUDetailBlendLoc = gl.getUniformLocation(groundProgram, 'u_detailBlend');
        gUGridParityLoc = gl.getUniformLocation(groundProgram, 'u_gridParity');
      }

      wallProgram = linkProgram(gl, WALL_VERT_SRC, WALL_FRAG_SRC);
      if (wallProgram) {
        wAPosLoc = gl.getAttribLocation(wallProgram, 'a_pos');
        wAUvLoc = gl.getAttribLocation(wallProgram, 'a_uv');
        wATileLoc = gl.getAttribLocation(wallProgram, 'a_tile');
        wAShadeLoc = gl.getAttribLocation(wallProgram, 'a_shade');
        wUMatrixLoc = gl.getUniformLocation(wallProgram, 'u_matrix');
        wUAtlasTexLoc = gl.getUniformLocation(wallProgram, 'u_atlasTex');
        wUBlockCountLoc = gl.getUniformLocation(wallProgram, 'u_blockCount');
        wUCellStepLoc = gl.getUniformLocation(wallProgram, 'u_cellStep');
        wUOpacityLoc = gl.getUniformLocation(wallProgram, 'u_opacity');
      }

      quadBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
        gl.STATIC_DRAW,
      );

      wallBuffer = gl.createBuffer();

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

      if (groundProgram) {
        gl.deleteProgram(groundProgram);
        groundProgram = null;
      }
      if (wallProgram) {
        gl.deleteProgram(wallProgram);
        wallProgram = null;
      }
      if (quadBuffer) {
        gl.deleteBuffer(quadBuffer);
        quadBuffer = null;
      }
      if (wallBuffer) {
        gl.deleteBuffer(wallBuffer);
        wallBuffer = null;
      }
      if (atlasTex) {
        gl.deleteTexture(atlasTex);
        atlasTex = null;
      }
      if (gridTex) {
        gl.deleteTexture(gridTex);
        gridTex = null;
      }
      wallVertexCount = 0;
      atlasReady = false;
      glRef = null;
    },

    render(gl, options: CustomRenderMethodInput) {
      if (!groundProgram || !quadBuffer) return;

      if (pendingAtlasData) {
        uploadAtlas(gl, pendingAtlasData);
        pendingAtlasData = null;
      }
      if (pendingGridData) {
        uploadGridAndWalls(
          gl,
          pendingGridData.data,
          pendingGridData.w,
          pendingGridData.h,
          pendingGridData.wallVerts,
        );
        pendingGridData = null;
      }

      if (!atlasReady || !atlasTex || !gridActive || !gridTex) return;

      const zoom = map.getZoom();
      const opacity = computeOpacity(zoom);
      if (opacity <= 0.001) return;
      const detailBlend = computeDetailBlend(zoom);
      const useWaterDepth = waterDepthEnabled && zoom >= 14.5;

      const mainMatrix = options.defaultProjectionData?.mainMatrix;
      if (!mainMatrix) return;

      // High-precision Float64 origin shift to eliminate Float32 jitter at street zoom
      const x0 = gridMinBx / WORLD_BLOCKS;
      const y0 = gridMinBy / WORLD_BLOCKS;
      const spanX = (gridW * gridCellStep) / WORLD_BLOCKS;
      const spanY = (gridH * gridCellStep) / WORLD_BLOCKS;

      const shifted = new Float32Array(16);
      for (let i = 0; i < 12; i++) {
        shifted[i] = mainMatrix[i];
      }
      shifted[12] = mainMatrix[0] * x0 + mainMatrix[4] * y0 + mainMatrix[12];
      shifted[13] = mainMatrix[1] * x0 + mainMatrix[5] * y0 + mainMatrix[13];
      shifted[14] = mainMatrix[2] * x0 + mainMatrix[6] * y0 + mainMatrix[14];
      shifted[15] = mainMatrix[3] * x0 + mainMatrix[7] * y0 + mainMatrix[15];

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      // Shared textures
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, gridTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);

      // Pass 1: Land top faces (z = +1m when water depth active so water stays at z = 0)
      gl.useProgram(groundProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.enableVertexAttribArray(gAUvLoc);
      gl.vertexAttribPointer(gAUvLoc, 2, gl.FLOAT, false, 0, 0);

      gl.uniformMatrix4fv(gUMatrixLoc, false, shifted);
      gl.uniform2f(gUSpanLoc, spanX, spanY);
      gl.uniform2f(gUGridBlocksLoc, gridW * gridCellStep, gridH * gridCellStep);
      gl.uniform1f(gUZOffsetLoc, useWaterDepth ? 1.0 / WORLD_BLOCKS : 0.0);
      gl.uniform2f(gUGridSizeLoc, gridW, gridH);
      gl.uniform1f(gUCellStepLoc, gridCellStep);
      gl.uniform1f(gUBlockCountLoc, ATLAS_COUNT);
      gl.uniform1f(gUOpacityLoc, opacity);
      gl.uniform1f(gUPassModeLoc, 0.0);
      gl.uniform1f(gUDetailBlendLoc, detailBlend);
      gl.uniform2f(
        gUGridParityLoc,
        Math.floor(gridMinBx / gridCellStep) & 1,
        Math.floor(gridMinBy / gridCellStep) & 1,
      );
      gl.uniform1i(gUGridTexLoc, 0);
      gl.uniform1i(gUAtlasTexLoc, 1);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Pass 2: Water top faces (always at z = 0.0 so base map never occludes it)
      gl.uniform1f(gUZOffsetLoc, 0.0);
      gl.uniform1f(gUPassModeLoc, 1.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(gAUvLoc);

      // Pass 3: 1m vertical shoreline cliff walls (skipped when zoomed out to prevent flicker)
      if (useWaterDepth && wallProgram && wallBuffer && wallVertexCount > 0) {
        gl.useProgram(wallProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, wallBuffer);

        gl.enableVertexAttribArray(wAPosLoc);
        gl.vertexAttribPointer(wAPosLoc, 3, gl.FLOAT, false, WALL_STRIDE, 0);
        gl.enableVertexAttribArray(wAUvLoc);
        gl.vertexAttribPointer(wAUvLoc, 2, gl.FLOAT, false, WALL_STRIDE, 12);
        gl.enableVertexAttribArray(wATileLoc);
        gl.vertexAttribPointer(wATileLoc, 1, gl.FLOAT, false, WALL_STRIDE, 20);
        gl.enableVertexAttribArray(wAShadeLoc);
        gl.vertexAttribPointer(wAShadeLoc, 1, gl.FLOAT, false, WALL_STRIDE, 24);

        gl.uniformMatrix4fv(wUMatrixLoc, false, shifted);
        gl.uniform1i(wUAtlasTexLoc, 1);
        gl.uniform1f(wUBlockCountLoc, ATLAS_COUNT);
        gl.uniform1f(wUCellStepLoc, gridCellStep);
        gl.uniform1f(wUOpacityLoc, opacity);

        gl.drawArrays(gl.TRIANGLES, 0, wallVertexCount);

        gl.disableVertexAttribArray(wAPosLoc);
        gl.disableVertexAttribArray(wAUvLoc);
        gl.disableVertexAttribArray(wATileLoc);
        gl.disableVertexAttribArray(wAShadeLoc);
      }

      gl.depthMask(false);
    },
  };

  const setWaterDepthEnabled = (enabled: boolean): void => {
    const wasEnabled = waterDepthEnabled;
    waterDepthEnabled = enabled;
    if (enabled && !wasEnabled && wallVertexCount === 0) {
      scheduleRebuild(0);
    }
    map.triggerRepaint();
  };

  const setBlockRoadsEnabled = (enabled: boolean): void => {
    if (blockRoadsEnabled === enabled) return;
    blockRoadsEnabled = enabled;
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
    if (map.getLayer(VOXEL_GROUND_LAYER_ID)) {
      map.removeLayer(VOXEL_GROUND_LAYER_ID);
    } else {
      map.off('move', onMove);
      map.off('moveend', onMoveEnd);
      map.off('idle', onIdle);
      map.off('sourcedata', onSourceData);
      if (glRef) {
        if (groundProgram) glRef.deleteProgram(groundProgram);
        if (wallProgram) glRef.deleteProgram(wallProgram);
        if (quadBuffer) glRef.deleteBuffer(quadBuffer);
        if (wallBuffer) glRef.deleteBuffer(wallBuffer);
        if (atlasTex) glRef.deleteTexture(atlasTex);
        if (gridTex) glRef.deleteTexture(gridTex);
      }
      glRef = null;
    }
  };

  return {
    layer,
    updateAtlas,
    setWaterDepthEnabled,
    setBlockRoadsEnabled,
    invalidate,
    destroy,
  };
}
