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
  loadBlockImageData,
} from './groundTextures';

export const VOXEL_GROUND_LAYER_ID = 'cubro-voxel-ground';

/**
 * 2^25 blocks across Web Mercator [0, 1].
 * At Seoul's latitude (37.5665°), 1 block ≈ 0.946m (~1m × 1m Minecraft block).
 */
const WORLD_BLOCKS = 33554432;
const MAX_GRID_DIM = 512;
const TILE_PX = 16;

interface BlockPaletteEntry {
  id: number;
  key: BlockKey;
  rgb: readonly [number, number, number];
  hex: string;
}

/**
 * Maximally separated RGB colors prevent canvas anti-aliasing from
 * misclassifying block IDs along diagonal or curved polygon edges.
 */
const BLOCK_PALETTE: readonly BlockPaletteEntry[] = [
  { id: 0, key: 'grass_block_top', rgb: [0, 255, 0], hex: '#00ff00' },
  { id: 1, key: 'oak_leaves', rgb: [0, 100, 0], hex: '#006400' },
  { id: 2, key: 'water_still', rgb: [0, 0, 255], hex: '#0000ff' },
  { id: 3, key: 'sand', rgb: [255, 255, 0], hex: '#ffff00' },
  { id: 4, key: 'snow', rgb: [255, 255, 255], hex: '#ffffff' },
  { id: 5, key: 'dirt_path_top', rgb: [255, 128, 0], hex: '#ff8000' },
  { id: 6, key: 'stone', rgb: [128, 128, 128], hex: '#808080' },
  { id: 7, key: 'cobblestone', rgb: [64, 64, 64], hex: '#404040' },
  { id: 8, key: 'gray_concrete', rgb: [255, 0, 255], hex: '#ff00ff' },
];

const BLOCK_COUNT = BLOCK_PALETTE.length;

const ID_GRASS = 0;
const ID_OAK_LEAVES = 1;
const ID_WATER = 2;
const ID_SAND = 3;
const ID_SNOW = 4;
const ID_DIRT_PATH = 5;
const ID_STONE = 6;
const ID_COBBLESTONE = 7;
const ID_GRAY_CONCRETE = 8;

const VERTEX_SHADER_SRC = `
attribute vec2 a_uv;
uniform mat4 u_matrix;
uniform vec2 u_span;
uniform vec2 u_gridBlocks;
varying vec2 v_localBlock;

void main() {
  vec2 pos = a_uv * u_span;
  gl_Position = u_matrix * vec4(pos, 0.0, 1.0);
  v_localBlock = a_uv * u_gridBlocks;
}
`;

const FRAGMENT_SHADER_SRC = `
precision highp float;
uniform sampler2D u_gridTex;
uniform sampler2D u_atlasTex;
uniform vec2 u_gridSize;
uniform float u_cellStep;
uniform float u_blockCount;
uniform float u_opacity;
varying vec2 v_localBlock;

void main() {
  vec2 cellIdx = floor(v_localBlock / u_cellStep);
  vec2 clampedIdx = clamp(cellIdx, vec2(0.0), u_gridSize - vec2(1.0));
  vec2 gridUV = (clampedIdx + 0.5) / u_gridSize;
  float blockId = floor(texture2D(u_gridTex, gridUV).r * 255.0 + 0.5);

  // World-locked 1m × 1m UV — never locked to screen pixels
  vec2 blockUV = fract(v_localBlock);
  vec2 tileUV = clamp(blockUV, vec2(0.01), vec2(0.99));
  vec2 atlasUV = vec2((blockId + tileUV.x) / u_blockCount, tileUV.y);
  vec4 texColor = texture2D(u_atlasTex, atlasUV);

  // Premultiplied alpha to match MapLibre's default blend mode
  gl_FragColor = vec4(texColor.rgb * u_opacity, u_opacity);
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

function lngLatToBlock(lng: number, lat: number): [number, number] {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const x = (lng + 180) / 360;
  const latRad = (clampedLat * Math.PI) / 180;
  const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / (2 * Math.PI);
  return [x * WORLD_BLOCKS, y * WORLD_BLOCKS];
}

function nearestBlockId(r: number, g: number, b: number): number {
  let bestId = ID_GRASS;
  let bestDist = Infinity;
  for (let i = 0; i < BLOCK_COUNT; i++) {
    const [pr, pg, pb] = BLOCK_PALETTE[i].rgb;
    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      bestId = i;
    }
  }
  return bestId;
}

function pickCellStep(zoom: number): number {
  if (zoom < 12.8) return 0; // Inactive — show biome color fallback
  if (zoom >= 15.0) return 1; // Exact 1m × 1m blocks
  if (zoom >= 14.0) return 2;
  if (zoom >= 13.0) return 4;
  return 8;
}

function computeOpacity(zoom: number): number {
  if (zoom <= 12.8) return 0;
  if (zoom >= 13.6) return 1;
  return (zoom - 12.8) / (13.6 - 12.8);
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

export interface VoxelGroundController {
  layer: CustomLayerInterface;
  updateAtlas: (customPack: LoadedTexturePack | null) => Promise<void>;
  invalidate: () => void;
  destroy: () => void;
}

export function createVoxelGroundLayer(map: MapLibreMap): VoxelGroundController {
  let glRef: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  let program: WebGLProgram | null = null;
  let quadBuffer: WebGLBuffer | null = null;
  let atlasTex: WebGLTexture | null = null;
  let gridTex: WebGLTexture | null = null;

  let aUvLoc = -1;
  let uMatrixLoc: WebGLUniformLocation | null = null;
  let uSpanLoc: WebGLUniformLocation | null = null;
  let uGridBlocksLoc: WebGLUniformLocation | null = null;
  let uGridTexLoc: WebGLUniformLocation | null = null;
  let uAtlasTexLoc: WebGLUniformLocation | null = null;
  let uGridSizeLoc: WebGLUniformLocation | null = null;
  let uCellStepLoc: WebGLUniformLocation | null = null;
  let uBlockCountLoc: WebGLUniformLocation | null = null;
  let uOpacityLoc: WebGLUniformLocation | null = null;

  let atlasReady = false;
  let pendingAtlasData: Uint8Array | null = null;

  let gridActive = false;
  let gridMinBx = 0;
  let gridMinBy = 0;
  let gridW = 0;
  let gridH = 0;
  let gridCellStep = 1;
  let pendingGridData: { data: Uint8Array; w: number; h: number } | null = null;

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
      BLOCK_COUNT * TILE_PX,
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

  const uploadGrid = (
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    data: Uint8Array,
    w: number,
    h: number,
  ) => {
    if (!gridTex) {
      gridTex = gl.createTexture();
    }
    if (!gridTex) return;
    gl.bindTexture(gl.TEXTURE_2D, gridTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };

  const updateAtlas = async (customPack: LoadedTexturePack | null): Promise<void> => {
    const atlasWidth = BLOCK_COUNT * TILE_PX;
    const buffer = new Uint8Array(atlasWidth * TILE_PX * 4);

    await Promise.all(
      BLOCK_PALETTE.map(async (entry) => {
        let imgData: ImageData | null = null;
        const primaryUrl = customPack?.textures[entry.key] ?? getDefaultBlockTextureUrl(entry.key);
        try {
          imgData = await loadBlockImageData(primaryUrl, TILE_PX);
        } catch {
          if (customPack?.textures[entry.key]) {
            try {
              imgData = await loadBlockImageData(
                getDefaultBlockTextureUrl(entry.key),
                TILE_PX,
              );
            } catch {
              imgData = null;
            }
          }
        }

        if (!imgData) {
          // Solid fallback fill if texture failed to load
          const [r, g, b] = entry.rgb;
          for (let y = 0; y < TILE_PX; y++) {
            for (let x = 0; x < TILE_PX; x++) {
              const dst = (y * atlasWidth + (entry.id * TILE_PX + x)) * 4;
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
            const dIdx = (y * atlasWidth + (entry.id * TILE_PX + x)) * 4;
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
    if (desiredStep !== gridCellStep) return false;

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
    const cellStep = pickCellStep(zoom);
    if (cellStep <= 0) {
      gridActive = false;
      pendingGridData = null;
      map.triggerRepaint();
      return;
    }

    const bounds = map.getBounds();
    const [rawMinBx, rawMinBy] = lngLatToBlock(bounds.getWest(), bounds.getNorth());
    const [rawMaxBx, rawMaxBy] = lngLatToBlock(bounds.getEast(), bounds.getSouth());

    const padX = Math.max(cellStep * 8, (rawMaxBx - rawMinBx) * 0.2);
    const padY = Math.max(cellStep * 8, (rawMaxBy - rawMinBy) * 0.2);

    let minBx = Math.floor((rawMinBx - padX) / cellStep) * cellStep;
    let maxBx = Math.ceil((rawMaxBx + padX) / cellStep) * cellStep;
    let minBy = Math.floor((rawMinBy - padY) / cellStep) * cellStep;
    let maxBy = Math.ceil((rawMaxBy + padY) / cellStep) * cellStep;

    // Clamp overly large tilted horizons to a centered MAX_GRID_DIM × MAX_GRID_DIM window
    const spanW = Math.round((maxBx - minBx) / cellStep);
    const spanH = Math.round((maxBy - minBy) / cellStep);
    if (spanW > MAX_GRID_DIM || spanH > MAX_GRID_DIM) {
      const center = map.getCenter();
      const [cbx, cby] = lngLatToBlock(center.lng, center.lat);
      const halfBlocks = Math.floor(MAX_GRID_DIM / 2) * cellStep;
      if (spanW > MAX_GRID_DIM) {
        const snappedCbx = Math.floor(cbx / cellStep) * cellStep;
        minBx = snappedCbx - halfBlocks;
        maxBx = minBx + MAX_GRID_DIM * cellStep;
      }
      if (spanH > MAX_GRID_DIM) {
        const snappedCby = Math.floor(cby / cellStep) * cellStep;
        minBy = snappedCby - halfBlocks;
        maxBy = minBy + MAX_GRID_DIM * cellStep;
      }
    }

    minBx = Math.max(0, minBx);
    minBy = Math.max(0, minBy);
    maxBx = Math.min(WORLD_BLOCKS, maxBx);
    maxBy = Math.min(WORLD_BLOCKS, maxBy);

    const w = Math.max(1, Math.min(MAX_GRID_DIM, Math.round((maxBx - minBx) / cellStep)));
    const h = Math.max(1, Math.min(MAX_GRID_DIM, Math.round((maxBy - minBy) / cellStep)));

    if (offscreenCanvas.width !== w || offscreenCanvas.height !== h) {
      offscreenCanvas.width = w;
      offscreenCanvas.height = h;
    }

    offscreenCtx.imageSmoothingEnabled = false;
    offscreenCtx.fillStyle = BLOCK_PALETTE[ID_GRASS].hex;
    offscreenCtx.fillRect(0, 0, w, h);

    const activeLayers = GROUND_QUERY_LAYER_IDS.filter((id) => Boolean(map.getLayer(id)));
    if (activeLayers.length > 0) {
      const features = map.queryRenderedFeatures({ layers: activeLayers });

      const byLayer = new Map<string, typeof features>();
      for (const id of GROUND_QUERY_LAYER_IDS) {
        byLayer.set(id, []);
      }
      for (const f of features) {
        const list = byLayer.get(f.layer.id);
        if (list) list.push(f);
      }

      const drawPolygonFeatureList = (
        layerId: string,
        pickId: (props: Record<string, unknown>) => number,
      ) => {
        const list = byLayer.get(layerId);
        if (!list || list.length === 0) return;
        for (const f of list) {
          const geom = f.geometry;
          if (!geom) continue;
          const blockId = pickId((f.properties ?? {}) as Record<string, unknown>);
          offscreenCtx.fillStyle = BLOCK_PALETTE[blockId].hex;
          if (geom.type === 'Polygon') {
            drawPolygonCoords(offscreenCtx, geom.coordinates as number[][][], minBx, minBy, cellStep);
          } else if (geom.type === 'MultiPolygon') {
            const polys = geom.coordinates as number[][][][];
            for (let p = 0; p < polys.length; p++) {
              drawPolygonCoords(offscreenCtx, polys[p], minBx, minBy, cellStep);
            }
          }
        }
      };

      // Priority order (bottom → top): urban → farmland → park → landcover → water → waterway
      drawPolygonFeatureList('cubro-ground-urban-color', (p) =>
        urbanBlockId(typeof p.class === 'string' ? p.class : ''),
      );
      drawPolygonFeatureList('cubro-ground-farmland-color', () => ID_DIRT_PATH);
      drawPolygonFeatureList('cubro-ground-park-color', () => ID_GRASS);
      drawPolygonFeatureList('cubro-ground-landcover-color', (p) =>
        landcoverBlockId(typeof p.class === 'string' ? p.class : ''),
      );
      drawPolygonFeatureList('cubro-ground-water-color', () => ID_WATER);

      const waterways = byLayer.get('cubro-ground-waterway-line');
      if (waterways && waterways.length > 0) {
        offscreenCtx.strokeStyle = BLOCK_PALETTE[ID_WATER].hex;
        offscreenCtx.lineWidth = Math.max(1, Math.round(3 / cellStep));
        offscreenCtx.lineJoin = 'miter';
        offscreenCtx.lineCap = 'square';
        for (const f of waterways) {
          const geom = f.geometry;
          if (!geom) continue;
          if (geom.type === 'LineString') {
            strokeLineCoords(offscreenCtx, geom.coordinates as number[][], minBx, minBy, cellStep);
          } else if (geom.type === 'MultiLineString') {
            const lines = geom.coordinates as number[][][];
            for (let l = 0; l < lines.length; l++) {
              strokeLineCoords(offscreenCtx, lines[l], minBx, minBy, cellStep);
            }
          }
        }
      }
    }

    const pixels = offscreenCtx.getImageData(0, 0, w, h).data;
    const gridData = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const pIdx = i * 4;
      gridData[pIdx] = nearestBlockId(pixels[pIdx], pixels[pIdx + 1], pixels[pIdx + 2]);
      gridData[pIdx + 1] = 0;
      gridData[pIdx + 2] = 0;
      gridData[pIdx + 3] = 255;
    }

    gridMinBx = minBx;
    gridMinBy = minBy;
    gridW = w;
    gridH = h;
    gridCellStep = cellStep;
    gridActive = true;
    pendingGridData = { data: gridData, w, h };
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
      scheduleRebuild(60);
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
    renderingMode: '2d',

    onAdd(_map, gl) {
      glRef = gl;

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      if (!vs || !fs) return;

      const prog = gl.createProgram();
      if (!prog) return;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return;
      }

      program = prog;
      aUvLoc = gl.getAttribLocation(prog, 'a_uv');
      uMatrixLoc = gl.getUniformLocation(prog, 'u_matrix');
      uSpanLoc = gl.getUniformLocation(prog, 'u_span');
      uGridBlocksLoc = gl.getUniformLocation(prog, 'u_gridBlocks');
      uGridTexLoc = gl.getUniformLocation(prog, 'u_gridTex');
      uAtlasTexLoc = gl.getUniformLocation(prog, 'u_atlasTex');
      uGridSizeLoc = gl.getUniformLocation(prog, 'u_gridSize');
      uCellStepLoc = gl.getUniformLocation(prog, 'u_cellStep');
      uBlockCountLoc = gl.getUniformLocation(prog, 'u_blockCount');
      uOpacityLoc = gl.getUniformLocation(prog, 'u_opacity');

      quadBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
        gl.STATIC_DRAW,
      );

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
      if (quadBuffer) {
        gl.deleteBuffer(quadBuffer);
        quadBuffer = null;
      }
      if (atlasTex) {
        gl.deleteTexture(atlasTex);
        atlasTex = null;
      }
      if (gridTex) {
        gl.deleteTexture(gridTex);
        gridTex = null;
      }
      atlasReady = false;
      glRef = null;
    },

    render(gl, options: CustomRenderMethodInput) {
      if (!program || !quadBuffer) return;

      if (pendingAtlasData) {
        uploadAtlas(gl, pendingAtlasData);
        pendingAtlasData = null;
      }
      if (pendingGridData) {
        uploadGrid(gl, pendingGridData.data, pendingGridData.w, pendingGridData.h);
        pendingGridData = null;
      }

      if (!atlasReady || !atlasTex || !gridActive || !gridTex) return;

      const opacity = computeOpacity(map.getZoom());
      if (opacity <= 0.001) return;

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

      gl.useProgram(program);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);

      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.enableVertexAttribArray(aUvLoc);
      gl.vertexAttribPointer(aUvLoc, 2, gl.FLOAT, false, 0, 0);

      gl.uniformMatrix4fv(uMatrixLoc, false, shifted);
      gl.uniform2f(uSpanLoc, spanX, spanY);
      gl.uniform2f(uGridBlocksLoc, gridW * gridCellStep, gridH * gridCellStep);
      gl.uniform2f(uGridSizeLoc, gridW, gridH);
      gl.uniform1f(uCellStepLoc, gridCellStep);
      gl.uniform1f(uBlockCountLoc, BLOCK_COUNT);
      gl.uniform1f(uOpacityLoc, opacity);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, gridTex);
      gl.uniform1i(uGridTexLoc, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.uniform1i(uAtlasTexLoc, 1);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(aUvLoc);
    },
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
        if (program) glRef.deleteProgram(program);
        if (quadBuffer) glRef.deleteBuffer(quadBuffer);
        if (atlasTex) glRef.deleteTexture(atlasTex);
        if (gridTex) glRef.deleteTexture(gridTex);
      }
      glRef = null;
    }
  };

  return { layer, updateAtlas, invalidate, destroy };
}
