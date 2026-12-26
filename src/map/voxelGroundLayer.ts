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
  GROUND_QUERY_LAYER_IDS,
  MIP_ATLAS_HEIGHT,
  MIP_TILE_PX,
  ROAD_QUERY_LAYER_ID,
  SAMPLE_MIP_ATLAS_GLSL,
  buildMipmappedAtlas,
} from './groundTextures';
import {
  ensureTerrariumTilesForBounds,
  pickDemZoom,
  sampleElevationBlocks,
} from './terrainElevation';

export const VOXEL_GROUND_LAYER_ID = 'cubro-voxel-ground';

/**
 * 2^25 blocks across Web Mercator [0, 1].
 * At Seoul's latitude (37.5665°), 1 block ≈ 0.946m (~1m × 1m Minecraft block).
 */
export const WORLD_BLOCKS = 33554432;
const MAX_GRID_DIM = 1536;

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
const ID_RED_SAND = 12;
const ID_COARSE_DIRT = 13;
const ID_PACKED_ICE = 14;
const ID_MOSS_BLOCK = 15;
const ID_PODZOL = 16;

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
  'red_sand', // 12
  'coarse_dirt', // 13
  'packed_ice', // 14
  'moss_block', // 15
  'podzol_top', // 16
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
  [191, 103, 33], // red_sand
  [134, 96, 67], // coarse_dirt
  [141, 180, 250], // packed_ice
  [89, 119, 45], // moss_block
  [92, 65, 36], // podzol_top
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
  ID_RED_SAND, // 12: red_sand
  ID_COARSE_DIRT, // 13: coarse_dirt
  ID_PACKED_ICE, // 14: packed_ice
  ID_MOSS_BLOCK, // 15: moss_block
  ID_PODZOL, // 16: podzol_top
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
uniform float u_is2DMap; // 1.0 = 2D Minecraft filled_map mode, 0.0 = 3D mipmapped world blocks
uniform float u_mipLevel; // 0.0 (16×16 sharp) → 4.0 (1×1 smooth average)
uniform vec2 u_gridParity; // Global cell origin parity (0 or 1) to lock checkerboard to world coords
varying vec2 v_localBlock;

${SAMPLE_MIP_ATLAS_GLSL}

float mapCellHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

vec3 minecraftMapColor(float blockId, float waterDist, float shadowHint, vec2 cellIdx, vec2 gridOrigin) {
  vec2 worldCell = cellIdx + gridOrigin;
  float checker = mod(worldCell.x + worldCell.y, 2.0);

  // Authentic Minecraft filled_map 6-band bathymetry with checkerboard dithering
  if (abs(blockId - 2.0) < 0.5) {
    vec3 shallow = vec3(0.251, 0.251, 1.000); // #4040FF
    vec3 mid = vec3(0.216, 0.216, 0.863);     // #3737DC
    vec3 deep = vec3(0.169, 0.169, 0.710);    // #2B2BB5
    vec3 abyss = vec3(0.141, 0.141, 0.604);   // #24249A

    vec3 col;
    if (waterDist <= 2.0) col = shallow;
    else if (waterDist <= 4.0) col = checker > 0.5 ? shallow : mid;
    else if (waterDist <= 7.0) col = mid;
    else if (waterDist <= 11.0) col = checker > 0.5 ? mid : deep;
    else if (waterDist <= 18.0) col = deep;
    else col = checker > 0.5 ? deep : abyss;

    // Slight cast shadow along northern shoreline edges
    if (shadowHint < 0.25) {
      col *= 0.84;
    }
    return col;
  }

  // Base Minecraft map palette colors
  vec3 base;
  if (blockId < 0.5) base = vec3(0.498, 0.698, 0.220);      // grass #7fb238
  else if (blockId < 1.5) base = vec3(0.000, 0.486, 0.000); // oak_leaves #007c00
  else if (blockId < 3.5) base = vec3(0.969, 0.914, 0.639); // sand #f7e9a3
  else if (blockId < 4.5) base = vec3(1.000, 1.000, 1.000); // snow #ffffff
  else if (blockId < 5.5) base = vec3(0.592, 0.427, 0.302); // dirt_path #976d4d
  else if (blockId < 6.5) base = vec3(0.439, 0.439, 0.439); // stone #707070
  else if (blockId < 7.5) base = vec3(0.392, 0.392, 0.392); // cobblestone #646464
  else if (blockId < 10.5) base = vec3(0.298, 0.298, 0.298); // gray_concrete #4c4c4c
  else if (blockId < 11.5) base = vec3(0.180, 0.190, 0.220); // black_concrete asphalt road
  else if (blockId < 12.5) base = vec3(0.847, 0.498, 0.200); // red_sand #d87f33 (Australia/US SW)
  else if (blockId < 13.5) base = vec3(0.592, 0.482, 0.290); // coarse_dirt/savanna #977b4a
  else if (blockId < 14.5) base = vec3(0.627, 0.627, 1.000); // packed_ice #a0a0ff
  else if (blockId < 15.5) base = vec3(0.298, 0.498, 0.200); // moss_block #4c7f33 (rainforest)
  else base = vec3(0.416, 0.322, 0.188);                    // podzol #6a5230 (taiga)

  // Authentic Minecraft 3-level map relief shading (180/255, 220/255, 255/255)
  float nFine = mapCellHash(worldCell);
  float nCoarse = mapCellHash(floor(worldCell * 0.25));
  float nHeight = nCoarse * 0.65 + nFine * 0.35;
  float nNorth = mapCellHash(floor((worldCell - vec2(0.0, 1.0)) * 0.25)) * 0.65 + mapCellHash(worldCell - vec2(0.0, 1.0)) * 0.35;
  float slope = nHeight - nNorth;

  float shade = 0.863; // 220/255 midtone
  if (shadowHint < 0.25) {
    shade = 0.706;     // 180/255 cast shadow south of forest canopy
  } else if (shadowHint > 0.75) {
    shade = (nFine < 0.12) ? 0.863 : 1.000; // 255/255 sunlit edge above water
  } else if (slope > 0.14 || nFine > 0.78) {
    shade = 1.000;     // 255/255 bright face
  } else if (slope < -0.14 || nFine < 0.20) {
    shade = 0.706;     // 180/255 shadow face
  }
  return base * shade;
}

vec3 pixelLiteGroundColor(float blockId, vec2 cellIdx, vec2 gridOrigin) {
  vec2 worldCell = cellIdx + gridOrigin;
  // Soft blocky 2-tier pixel noise matching the reference map tiles
  float n1 = mapCellHash(worldCell);
  float n2 = mapCellHash(floor(worldCell * 0.5));
  float n = n1 * 0.55 + n2 * 0.45;
  float tone = n > 0.68 ? 1.055 : (n < 0.28 ? 0.92 : 0.99);

  // Vibrant pixelated blue-indigo water (#444CE6 range)
  if (abs(blockId - 2.0) < 0.5) {
    float wn = mapCellHash(floor(worldCell));
    vec3 baseW = wn > 0.66
      ? vec3(0.305, 0.345, 0.900)
      : (wn < 0.30 ? vec3(0.220, 0.255, 0.785) : vec3(0.263, 0.302, 0.855));
    return baseW;
  }

  vec3 base;
  if (blockId < 0.5) base = vec3(0.376, 0.620, 0.212);       // grass: crisp natural green
  else if (blockId < 1.5) base = vec3(0.306, 0.533, 0.165);  // oak_leaves: richer park green
  else if (blockId < 3.5) base = vec3(0.910, 0.855, 0.620);  // sand
  else if (blockId < 4.5) base = vec3(0.955, 0.960, 0.965);  // snow
  else if (blockId < 5.5) base = vec3(0.640, 0.640, 0.650);  // dirt_path -> light-mid road gray
  else if (blockId < 6.5) base = vec3(0.840, 0.840, 0.848);  // stone -> bright pavement gray
  else if (blockId < 7.5) base = vec3(0.815, 0.815, 0.824);  // cobblestone -> light pavement gray
  else if (blockId < 10.5) base = vec3(0.865, 0.865, 0.872); // gray_concrete -> clean light gray ground
  else if (blockId < 11.5) base = vec3(0.580, 0.585, 0.600); // asphalt road -> crisp medium gray
  else if (blockId < 12.5) base = vec3(0.847, 0.530, 0.275); // red_sand
  else if (blockId < 13.5) base = vec3(0.690, 0.605, 0.420); // coarse_dirt/savanna
  else if (blockId < 14.5) base = vec3(0.680, 0.785, 0.985); // packed_ice
  else if (blockId < 15.5) base = vec3(0.315, 0.545, 0.195); // moss_block
  else base = vec3(0.455, 0.375, 0.255);                     // podzol

  return clamp(base * tone, 0.0, 1.0);
}

void main() {
  vec2 cellIdx = floor(v_localBlock / u_cellStep);
  vec2 clampedIdx = clamp(cellIdx, vec2(0.0), u_gridSize - vec2(1.0));
  vec2 gridUV = (clampedIdx + 0.5) / u_gridSize;
  vec4 cellSample = texture2D(u_gridTex, gridUV);
  float blockId = floor(cellSample.r * 255.0 + 0.5);
  float waterDist = floor(cellSample.g * 255.0 + 0.5);
  float shadowHint = cellSample.b;

  bool isWater = abs(blockId - 2.0) < 0.5;
  if (u_passMode < 0.5 && isWater) discard;
  if (u_passMode >= 0.5 && !isWater) discard;

  vec3 rgb;
  if (u_is2DMap > 1.5) {
    rgb = pixelLiteGroundColor(blockId, clampedIdx, u_gridParity);
  } else if (u_is2DMap > 0.5) {
    rgb = minecraftMapColor(blockId, waterDist, shadowHint, clampedIdx, u_gridParity);
  } else {
    // 3D mode: always world-locked 1m × 1m blocks filtered through Minecraft mip pyramid
    vec2 blockUV = fract(v_localBlock);
    vec4 texColor = sampleMipAtlas(u_atlasTex, blockId, blockUV, u_blockCount, u_mipLevel);
    rgb = isWater ? texColor.rgb * 0.96 : texColor.rgb;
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
uniform float u_mipLevel;
varying vec2 v_uv;
varying float v_tile;
varying float v_shade;

${SAMPLE_MIP_ATLAS_GLSL}

void main() {
  float tileU = fract(v_uv.x);
  float tileV = fract(v_uv.y);
  vec4 texColor = sampleMipAtlas(u_atlasTex, v_tile, vec2(tileU, tileV), u_blockCount, u_mipLevel);
  vec3 rgb = texColor.rgb * v_shade;
  gl_FragColor = vec4(rgb * u_opacity, u_opacity);
}
`;

const WALL_FLOATS_PER_VERTEX = 7; // x, y, z, u, v, tile, shade
const WALL_STRIDE = WALL_FLOATS_PER_VERTEX * 4;

const ROUTE_VERT_SRC = `
attribute vec3 a_pos;
uniform mat4 u_matrix;

void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
}
`;

const ROUTE_FRAG_SRC = `
precision mediump float;
uniform vec4 u_color;

void main() {
  gl_FragColor = vec4(u_color.rgb * u_color.a, u_color.a);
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

function blockToLngLat(bx: number, by: number): [number, number] {
  const lng = (bx / WORLD_BLOCKS) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * by) / WORLD_BLOCKS;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [lng, lat];
}

function pickDefaultBiomeBlock(lng: number, lat: number): number {
  // Polar ice / snow caps & Greenland / Antarctica
  if (lat > 74 || lat < -72) return ID_PACKED_ICE;
  if (lat > 66 || lat < -62 || (lat > 60 && lng > -58 && lng < -15)) return ID_SNOW;

  // Sahara & North Africa desert
  if (lat >= 15 && lat <= 33 && lng >= -17 && lng <= 35) return ID_SAND;
  // Arabian Peninsula & Middle East desert
  if (lat >= 12 && lat <= 33 && lng > 35 && lng <= 60) return ID_SAND;
  // Gobi / Taklamakan / Central Asia desert
  if (lat >= 36 && lat <= 46 && lng >= 55 && lng <= 108) return ID_SAND;
  // Atacama desert
  if (lat >= -28 && lat <= -16 && lng >= -72 && lng <= -67) return ID_SAND;

  // Australian Outback & US Southwest red desert
  if (lat >= -31 && lat <= -18 && lng >= 114 && lng <= 142) return ID_RED_SAND;
  if (lat >= 24 && lat <= 37 && lng >= -118 && lng <= -103) return ID_RED_SAND;

  // Sub-Saharan Sahel / East & Southern African Savanna
  if (lat >= 5 && lat < 15 && lng >= -17 && lng <= 45) return ID_COARSE_DIRT;
  if (lat >= -28 && lat <= -10 && lng >= 12 && lng <= 38) return ID_COARSE_DIRT;

  // Tropical rainforests (Amazon, Congo, SE Asia)
  if (lat >= -10 && lat <= 5 && lng >= -75 && lng <= -48) return ID_MOSS_BLOCK;
  if (lat >= -5 && lat <= 5 && lng >= 10 && lng <= 30) return ID_MOSS_BLOCK;
  if (lat >= -8 && lat <= 8 && lng >= 95 && lng <= 140) return ID_MOSS_BLOCK;

  // Boreal taiga
  if (lat >= 56 && lat <= 66) return ID_PODZOL;

  return ID_GRASS;
}

function pickCellStep(zoom: number, is2D: boolean): number {
  if (is2D) {
    // 2D Minecraft filled_map mode: natural ~3 CSS px per map pixel (balanced Minecraft detail)
    return Math.pow(2, Math.max(0, Math.round(17.5 - zoom)));
  }
  // 3D Minecraft-style distance LOD (textures stay world-locked 1m blocks via fract + mipmaps)
  if (zoom >= 15.5) return 1;
  if (zoom >= 14.0) return 2;
  return 4;
}

function computeOpacity(_zoom: number): number {
  return 1.0;
}

function computeMipLevel(zoom: number, _pitch: number): number {
  return Math.max(0, Math.min(3.0, (16.5 - zoom) * 0.75));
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

/**
 * Builds a single 3D stepped Minecraft terrain mesh from DEM elevations (`elevGrid`).
 * Uses 1D horizontal run-length merging on top faces so flat ground emits very few
 * triangles, and emits vertical cliff walls (grass_block_side, stone, sand, etc.)
 * wherever a cell is higher than its cardinal neighbor.
 */
function buildSteppedTerrainMesh(
  gridIds: Uint8Array,
  elevGrid: Uint8Array,
  w: number,
  h: number,
  cellStep: number,
): Float32Array {
  const stepM = cellStep / WORLD_BLOCKS;
  const invWorld = 1 / WORLD_BLOCKS;
  const out: number[] = [];

  for (let cy = 0; cy < h; cy++) {
    const rowOff = cy * w;
    const y0 = cy * stepM;
    const y1 = (cy + 1) * stepM;

    // 1. Run-length merged horizontal top faces
    let cx = 0;
    while (cx < w) {
      const id = gridIds[rowOff + cx];
      const elev = elevGrid[rowOff + cx];
      let end = cx + 1;
      while (
        end < w &&
        gridIds[rowOff + end] === id &&
        elevGrid[rowOff + end] === elev
      ) {
        end++;
      }

      const x0 = cx * stepM;
      const x1 = end * stepM;
      const z = elev * invWorld;
      const uSpan = (end - cx) * cellStep;
      const vSpan = cellStep;
      const shade = id === ID_WATER ? 0.96 : 1.0;

      // Triangle 1
      out.push(x0, y0, z, 0, 0, id, shade);
      out.push(x1, y0, z, uSpan, 0, id, shade);
      out.push(x1, y1, z, uSpan, vSpan, id, shade);
      // Triangle 2
      out.push(x0, y0, z, 0, 0, id, shade);
      out.push(x1, y1, z, uSpan, vSpan, id, shade);
      out.push(x0, y1, z, 0, vSpan, id, shade);

      cx = end;
    }

    // 2. Exposed vertical cliff walls where elev > neighborElev
    for (let x = 0; x < w; x++) {
      const id = gridIds[rowOff + x];
      if (id === ID_WATER) continue;

      const elev = elevGrid[rowOff + x];
      const tile = SIDE_TILE_FOR_BLOCK[id] ?? ATLAS_GRASS_SIDE;
      const x0 = x * stepM;
      const x1 = (x + 1) * stepM;
      const zTop = elev * invWorld;

      const emitWall = (
        ax: number,
        ay: number,
        bx: number,
        by: number,
        nElev: number,
        shade: number,
      ) => {
        const diff = elev - nElev;
        if (diff <= 0) return;
        const zBot = nElev * invWorld;
        out.push(ax, ay, zTop, 0, 0, tile, shade);
        out.push(ax, ay, zBot, 0, diff, tile, shade);
        out.push(bx, by, zTop, cellStep, 0, tile, shade);
        out.push(bx, by, zTop, cellStep, 0, tile, shade);
        out.push(ax, ay, zBot, 0, diff, tile, shade);
        out.push(bx, by, zBot, cellStep, diff, tile, shade);
      };

      if (cy > 0) emitWall(x0, y0, x1, y0, elevGrid[rowOff - w + x], 0.86);
      if (cy + 1 < h) emitWall(x0, y1, x1, y1, elevGrid[rowOff + w + x], 0.86);
      if (x > 0) emitWall(x0, y0, x0, y1, elevGrid[rowOff + x - 1], 0.74);
      if (x + 1 < w) emitWall(x1, y0, x1, y1, elevGrid[rowOff + x + 1], 0.74);
    }
  }

  return new Float32Array(out);
}

function buildRouteRibbonMesh(
  coords: [number, number][],
  minBx: number,
  minBy: number,
  cellStep: number,
  demZ: number,
  waterDepthEnabled: boolean,
): Float32Array {
  if (coords.length < 2) return new Float32Array(0);
  const invWorld = 1 / WORLD_BLOCKS;
  const bankOffset = waterDepthEnabled ? 1 : 0;
  const halfWidth = Math.max(1.5, cellStep * 0.75) * invWorld;
  const maxSegBlocks = Math.max(8, cellStep * 4);
  const out: number[] = [];

  for (let i = 0; i < coords.length - 1; i++) {
    const [bx0, by0] = lngLatToBlock(coords[i][0], coords[i][1]);
    const [bx1, by1] = lngLatToBlock(coords[i + 1][0], coords[i + 1][1]);
    const dxB = bx1 - bx0;
    const dyB = by1 - by0;
    const lenB = Math.hypot(dxB, dyB);
    if (lenB < 1e-4) continue;

    // Perpendicular unit normal in block space
    const nx = (-dyB / lenB) * halfWidth;
    const ny = (dxB / lenB) * halfWidth;

    const steps = Math.max(1, Math.min(64, Math.ceil(lenB / maxSegBlocks)));
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const sbx0 = bx0 + dxB * t0;
      const sby0 = by0 + dyB * t0;
      const sbx1 = bx0 + dxB * t1;
      const sby1 = by0 + dyB * t1;

      const x0 = (sbx0 - minBx) * invWorld;
      const y0 = (sby0 - minBy) * invWorld;
      const x1 = (sbx1 - minBx) * invWorld;
      const y1 = (sby1 - minBy) * invWorld;

      const e0 = sampleElevationBlocks(sbx0, sby0, WORLD_BLOCKS, demZ) ?? 0;
      const e1 = sampleElevationBlocks(sbx1, sby1, WORLD_BLOCKS, demZ) ?? 0;
      const z0 = (e0 + bankOffset + 0.6) * invWorld;
      const z1 = (e1 + bankOffset + 0.6) * invWorld;

      // Two triangles forming one ribbon segment
      out.push(
        x0 + nx, y0 + ny, z0,
        x0 - nx, y0 - ny, z0,
        x1 + nx, y1 + ny, z1,
        x1 + nx, y1 + ny, z1,
        x0 - nx, y0 - ny, z0,
        x1 - nx, y1 - ny, z1,
      );
    }
  }

  return new Float32Array(out);
}

export interface VoxelGroundController {
  layer: CustomLayerInterface;
  updateAtlas: (customPack: LoadedTexturePack | null) => Promise<void>;
  setWaterDepthEnabled: (enabled: boolean) => void;
  setBlockRoadsEnabled: (enabled: boolean) => void;
  setFlat2D: (flat: boolean) => void;
  setTerrainElevationEnabled: (enabled: boolean) => void;
  setLowQualityMode: (enabled: boolean) => void;
  setRouteCoords: (coords: [number, number][] | null) => void;
  invalidate: () => void;
  destroy: () => void;
}

export function createVoxelGroundLayer(map: MapLibreMap): VoxelGroundController {
  let glRef: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  let groundProgram: WebGLProgram | null = null;
  let wallProgram: WebGLProgram | null = null;
  let routeProgram: WebGLProgram | null = null;
  let quadBuffer: WebGLBuffer | null = null;
  let wallBuffer: WebGLBuffer | null = null;
  let routeBuffer: WebGLBuffer | null = null;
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
  let gUIs2DMapLoc: WebGLUniformLocation | null = null;
  let gUMipLevelLoc: WebGLUniformLocation | null = null;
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
  let wUMipLevelLoc: WebGLUniformLocation | null = null;

  // 3D elevated route shader locations
  let rAPosLoc = -1;
  let rUMatrixLoc: WebGLUniformLocation | null = null;
  let rUColorLoc: WebGLUniformLocation | null = null;

  let atlasReady = false;
  let pendingAtlasData: Uint8Array | null = null;
  let waterDepthEnabled = true;
  let blockRoadsEnabled = false;
  let flat2D = false;
  let terrainElevationEnabled = false;
  let lowQualityMode = false;
  let terrainMeshMode = false;
  let routeCoords: [number, number][] | null = null;

  let gridActive = false;
  let gridMinBx = 0;
  let gridMinBy = 0;
  let gridW = 0;
  let gridH = 0;
  let gridCellStep = 1;
  let gridBaseStep = 1;
  let wallVertexCount = 0;
  let routeVertexCount = 0;

  let pendingGridData: {
    data: Uint8Array;
    w: number;
    h: number;
    wallVerts: Float32Array;
    routeVerts: Float32Array;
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
      ATLAS_COUNT * MIP_TILE_PX,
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

  const uploadGridAndWalls = (
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    data: Uint8Array,
    w: number,
    h: number,
    wallVerts: Float32Array,
    routeVerts: Float32Array,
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

    if (!routeBuffer) {
      routeBuffer = gl.createBuffer();
    }
    if (routeBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, routeBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, routeVerts, gl.DYNAMIC_DRAW);
      routeVertexCount = routeVerts.length / 3;
    } else {
      routeVertexCount = 0;
    }
  };

  const updateAtlas = async (customPack: LoadedTexturePack | null): Promise<void> => {
    const buffer = await buildMipmappedAtlas(ATLAS_KEYS, ATLAS_FALLBACK_RGB, customPack);
    if (destroyed) return;
    pendingAtlasData = buffer;
    map.triggerRepaint();
  };

  const isViewportInsideGrid = (): boolean => {
    if (!gridActive) return false;
    const zoom = map.getZoom();
    const desiredStep = pickCellStep(zoom, flat2D);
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
    const useTerrainMesh = !flat2D && !lowQualityMode && terrainElevationEnabled && zoom >= 13.5;
    const rawBaseStep = pickCellStep(zoom, flat2D);
    const baseStep = lowQualityMode ? Math.max(2, rawBaseStep) : rawBaseStep;
    let cellStep = useTerrainMesh ? Math.max(baseStep, zoom >= 15.0 ? 2 : 4) : baseStep;

    const bounds = map.getBounds();
    const [viewMinBx, viewMinBy] = lngLatToBlock(bounds.getWest(), bounds.getNorth());
    const [viewMaxBx, viewMaxBy] = lngLatToBlock(bounds.getEast(), bounds.getSouth());

    const padX = Math.max(cellStep * 16, (viewMaxBx - viewMinBx) * 0.45);
    const padY = Math.max(cellStep * 16, (viewMaxBy - viewMinBy) * 0.45);

    const maxDim = useTerrainMesh ? 256 : lowQualityMode ? 512 : MAX_GRID_DIM;
    let rawMinBx = Math.max(0, viewMinBx - padX);
    let rawMinBy = Math.max(0, viewMinBy - padY);
    let rawMaxBx = Math.min(WORLD_BLOCKS, viewMaxBx + padX);
    let rawMaxBy = Math.min(WORLD_BLOCKS, viewMaxBy + padY);

    // Guarantee full coverage while capping 3D LOD doubling so maximum tilt never collapses detail
    const maxCellStep = flat2D
      ? WORLD_BLOCKS / 64
      : useTerrainMesh
        ? 8
        : Math.min(WORLD_BLOCKS / 64, baseStep * 2);
    while (
      cellStep < maxCellStep &&
      (Math.ceil((rawMaxBx - rawMinBx) / cellStep) > maxDim ||
        Math.ceil((rawMaxBy - rawMinBy) / cellStep) > maxDim)
    ) {
      cellStep *= 2;
    }

    const maxSpan = maxDim * cellStep;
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

    offscreenCtx.imageSmoothingEnabled = false;
    const gridIds = new Uint8Array(w * h);
    // Fast geographic biome base fill (coarse 4×4 sampling on huge grids for 60+ FPS)
    const sampleStride = w > 384 || h > 384 ? 4 : 1;
    for (let cy = 0; cy < h; cy += sampleStride) {
      const by = minBy + (cy + sampleStride * 0.5) * cellStep;
      const maxY = Math.min(h, cy + sampleStride);
      for (let cx = 0; cx < w; cx += sampleStride) {
        const bx = minBx + (cx + sampleStride * 0.5) * cellStep;
        const [lng, lat] = blockToLngLat(bx, by);
        const biomeId = pickDefaultBiomeBlock(lng, lat);
        const maxX = Math.min(w, cx + sampleStride);
        for (let yy = cy; yy < maxY; yy++) {
          const rowOff = yy * w;
          for (let xx = cx; xx < maxX; xx++) {
            gridIds[rowOff + xx] = biomeId;
          }
        }
      }
    }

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
    if (blockRoadsEnabled && zoom >= 8 && map.getLayer(ROAD_QUERY_LAYER_ID)) {
      const roadFeatures = map.queryRenderedFeatures({ layers: [ROAD_QUERY_LAYER_ID] });
      type RoadFeature = (typeof roadFeatures)[number];
      const isCloseUp = zoom >= 13 && cellStep <= 8;
      const tiers: Array<{ blockId: number; width: number; features: RoadFeature[] }> = isCloseUp
        ? [
            { blockId: ID_DIRT_PATH, width: Math.max(1, Math.round(2 / cellStep)), features: [] },
            { blockId: ID_COBBLESTONE, width: Math.max(1, Math.round(5 / cellStep)), features: [] },
            { blockId: ID_GRAY_CONCRETE, width: Math.max(2, Math.round(8 / cellStep)), features: [] },
            { blockId: ID_ROAD_ASPHALT, width: Math.max(2, Math.round(12 / cellStep)), features: [] },
          ]
        : [
            { blockId: ID_COBBLESTONE, width: 1, features: [] }, // secondary (zoom >= 11)
            { blockId: ID_GRAY_CONCRETE, width: 1, features: [] }, // primary / trunk / motorway
          ];

      for (const f of roadFeatures) {
        const geom = f.geometry;
        if (!geom || (geom.type !== 'LineString' && geom.type !== 'MultiLineString')) continue;
        const props = (f.properties ?? {}) as Record<string, unknown>;
        const cls = typeof props.class === 'string' ? props.class : '';
        if (isCloseUp) {
          if (cls === 'path' || cls === 'footway' || cls === 'pedestrian' || cls === 'track' || cls === 'steps') {
            tiers[0].features.push(f);
          } else if (cls === 'minor' || cls === 'service' || cls === 'residential' || cls === 'unclassified') {
            tiers[1].features.push(f);
          } else if (cls === 'tertiary' || cls === 'secondary') {
            tiers[2].features.push(f);
          } else if (cls === 'primary' || cls === 'trunk' || cls === 'motorway') {
            tiers[3].features.push(f);
          }
        } else {
          if (cls === 'secondary' && zoom >= 11) {
            tiers[0].features.push(f);
          } else if (cls === 'primary' || cls === 'trunk' || cls === 'motorway') {
            tiers[1].features.push(f);
          }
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

    // 2-pass Manhattan distance transform for water cells (0 = land, 1..255 = distance from shore)
    const waterDist = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      waterDist[i] = gridIds[i] === ID_WATER ? 255 : 0;
    }
    for (let cy = 0; cy < h; cy++) {
      const rowOff = cy * w;
      for (let cx = 0; cx < w; cx++) {
        const idx = rowOff + cx;
        let d = waterDist[idx];
        if (d === 0) continue;
        if (cy > 0 && waterDist[idx - w] + 1 < d) d = waterDist[idx - w] + 1;
        if (cx > 0 && waterDist[idx - 1] + 1 < d) d = waterDist[idx - 1] + 1;
        waterDist[idx] = d;
      }
    }
    for (let cy = h - 1; cy >= 0; cy--) {
      const rowOff = cy * w;
      for (let cx = w - 1; cx >= 0; cx--) {
        const idx = rowOff + cx;
        let d = waterDist[idx];
        if (d === 0) continue;
        if (cy + 1 < h && waterDist[idx + w] + 1 < d) d = waterDist[idx + w] + 1;
        if (cx + 1 < w && waterDist[idx + 1] + 1 < d) d = waterDist[idx + 1] + 1;
        waterDist[idx] = d;
      }
    }

    const gridData = new Uint8Array(w * h * 4);
    for (let cy = 0; cy < h; cy++) {
      const rowOff = cy * w;
      for (let cx = 0; cx < w; cx++) {
        const i = rowOff + cx;
        const id = gridIds[i];
        let shadowHint = 128;

        if (cy > 0) {
          const northId = gridIds[i - w];
          if (id === ID_WATER && northId !== ID_WATER) {
            shadowHint = 0; // Land casting shadow onto water directly south
          } else if (id !== ID_WATER && id !== ID_OAK_LEAVES && northId === ID_OAK_LEAVES) {
            shadowHint = 0; // Forest canopy casting shadow onto ground directly south
          }
        }
        if (shadowHint === 128 && cy + 1 < h && id !== ID_WATER && gridIds[i + w] === ID_WATER) {
          shadowHint = 255; // Sunlit shoreline bank above water
        }

        const pIdx = i * 4;
        gridData[pIdx] = id;
        gridData[pIdx + 1] = waterDist[i];
        gridData[pIdx + 2] = shadowHint;
        gridData[pIdx + 3] = 255;
      }
    }

    let wallVerts: Float32Array;
    let routeVerts: Float32Array = new Float32Array(0);
    if (useTerrainMesh) {
      const demZ = pickDemZoom(zoom);
      ensureTerrariumTilesForBounds(minBx, minBy, maxBx, maxBy, WORLD_BLOCKS, demZ, () => {
        scheduleRebuild(60);
      });
      const elevGrid = new Uint8Array(w * h);
      for (let cy = 0; cy < h; cy++) {
        const rowOff = cy * w;
        const by = minBy + (cy + 0.5) * cellStep;
        for (let cx = 0; cx < w; cx++) {
          const bx = minBx + (cx + 0.5) * cellStep;
          const raw = sampleElevationBlocks(bx, by, WORLD_BLOCKS, demZ) ?? 0;
          const id = gridIds[rowOff + cx];
          elevGrid[rowOff + cx] =
            id === ID_WATER ? raw : waterDepthEnabled ? raw + 1 : raw;
        }
      }
      wallVerts = buildSteppedTerrainMesh(gridIds, elevGrid, w, h, cellStep);
      if (routeCoords && routeCoords.length >= 2) {
        routeVerts = buildRouteRibbonMesh(
          routeCoords,
          minBx,
          minBy,
          cellStep,
          demZ,
          waterDepthEnabled,
        );
      }
      terrainMeshMode = true;
    } else {
      wallVerts =
        !flat2D && waterDepthEnabled && zoom >= 14.5
          ? buildShorelineWallVertices(gridIds, w, h, cellStep)
          : new Float32Array(0);
      terrainMeshMode = false;
    }

    gridMinBx = minBx;
    gridMinBy = minBy;
    gridW = w;
    gridH = h;
    gridCellStep = cellStep;
    gridBaseStep = baseStep;
    gridActive = true;
    pendingGridData = { data: gridData, w, h, wallVerts, routeVerts };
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
        gUIs2DMapLoc = gl.getUniformLocation(groundProgram, 'u_is2DMap');
        gUMipLevelLoc = gl.getUniformLocation(groundProgram, 'u_mipLevel');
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
        wUMipLevelLoc = gl.getUniformLocation(wallProgram, 'u_mipLevel');
      }

      routeProgram = linkProgram(gl, ROUTE_VERT_SRC, ROUTE_FRAG_SRC);
      if (routeProgram) {
        rAPosLoc = gl.getAttribLocation(routeProgram, 'a_pos');
        rUMatrixLoc = gl.getUniformLocation(routeProgram, 'u_matrix');
        rUColorLoc = gl.getUniformLocation(routeProgram, 'u_color');
      }

      quadBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
        gl.STATIC_DRAW,
      );

      wallBuffer = gl.createBuffer();
      routeBuffer = gl.createBuffer();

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
      if (routeProgram) {
        gl.deleteProgram(routeProgram);
        routeProgram = null;
      }
      if (quadBuffer) {
        gl.deleteBuffer(quadBuffer);
        quadBuffer = null;
      }
      if (wallBuffer) {
        gl.deleteBuffer(wallBuffer);
        wallBuffer = null;
      }
      if (routeBuffer) {
        gl.deleteBuffer(routeBuffer);
        routeBuffer = null;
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
      routeVertexCount = 0;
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
          pendingGridData.routeVerts,
        );
        pendingGridData = null;
      }

      if (!atlasReady || !atlasTex || !gridActive || !gridTex) return;

      const zoom = map.getZoom();
      const opacity = computeOpacity(zoom);
      if (opacity <= 0.001) return;
      const mipLevel = computeMipLevel(zoom, map.getPitch());
      const useWaterDepth = !flat2D && !lowQualityMode && waterDepthEnabled && zoom >= 14.5;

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

      if (terrainMeshMode) {
        // Draw entire 3D stepped terrain (run-length merged tops + cliff walls) in 1 draw call
        if (wallProgram && wallBuffer && wallVertexCount > 0) {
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
          gl.uniform1f(wUMipLevelLoc, mipLevel);

          gl.drawArrays(gl.TRIANGLES, 0, wallVertexCount);

          gl.disableVertexAttribArray(wAPosLoc);
          gl.disableVertexAttribArray(wAUvLoc);
          gl.disableVertexAttribArray(wATileLoc);
          gl.disableVertexAttribArray(wAShadeLoc);
        }

        if (routeProgram && routeBuffer && routeVertexCount > 0) {
          gl.useProgram(routeProgram);
          gl.bindBuffer(gl.ARRAY_BUFFER, routeBuffer);
          gl.enableVertexAttribArray(rAPosLoc);
          gl.vertexAttribPointer(rAPosLoc, 3, gl.FLOAT, false, 12, 0);
          gl.uniformMatrix4fv(rUMatrixLoc, false, shifted);
          gl.uniform4f(rUColorLoc, 0.012, 0.78, 0.353, 0.96);
          gl.drawArrays(gl.TRIANGLES, 0, routeVertexCount);
          gl.disableVertexAttribArray(rAPosLoc);
        }
      } else {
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
        gl.uniform1f(gUIs2DMapLoc, flat2D ? (lowQualityMode ? 2.0 : 1.0) : 0.0);
        gl.uniform1f(gUMipLevelLoc, mipLevel);
        gl.uniform2f(
          gUGridParityLoc,
          ((Math.floor(gridMinBx / gridCellStep) % 4096) + 4096) % 4096,
          ((Math.floor(gridMinBy / gridCellStep) % 4096) + 4096) % 4096,
        );
        gl.uniform1i(gUGridTexLoc, 0);
        gl.uniform1i(gUAtlasTexLoc, 1);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 2: Water top faces (always at z = 0.0 so base map never occludes it)
        gl.uniform1f(gUZOffsetLoc, 0.0);
        gl.uniform1f(gUPassModeLoc, 1.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(gAUvLoc);

        // Pass 3: 1m vertical shoreline cliff walls (skipped in 2D map mode or when zoomed out)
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
          gl.uniform1f(wUMipLevelLoc, mipLevel);

          gl.drawArrays(gl.TRIANGLES, 0, wallVertexCount);

          gl.disableVertexAttribArray(wAPosLoc);
          gl.disableVertexAttribArray(wAUvLoc);
          gl.disableVertexAttribArray(wATileLoc);
          gl.disableVertexAttribArray(wAShadeLoc);
        }
      }

      gl.depthMask(false);
    },
  };

  const setWaterDepthEnabled = (enabled: boolean): void => {
    const wasEnabled = waterDepthEnabled;
    waterDepthEnabled = enabled;
    if (terrainMeshMode || (enabled && !wasEnabled && wallVertexCount === 0)) {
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

  const setRouteCoords = (coords: [number, number][] | null): void => {
    routeCoords = coords && coords.length >= 2 ? coords : null;
    if (terrainMeshMode) {
      scheduleRebuild(0);
    }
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
        if (routeProgram) glRef.deleteProgram(routeProgram);
        if (quadBuffer) glRef.deleteBuffer(quadBuffer);
        if (wallBuffer) glRef.deleteBuffer(wallBuffer);
        if (routeBuffer) glRef.deleteBuffer(routeBuffer);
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
    setFlat2D,
    setTerrainElevationEnabled,
    setLowQualityMode,
    setRouteCoords,
    invalidate,
    destroy,
  };
}
