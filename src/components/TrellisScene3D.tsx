import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  Droplets,
  ExternalLink,
  Eye,
  Footprints,
  KeyRound,
  Loader2,
  Mountain,
  Orbit,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Repeat,
  Satellite,
  Sprout,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  IMAGERY_LAYERS,
  SATELLITE_IMAGERY_IDS,
  SMALL_PLOT_DEM_WARNING,
  computeVertexUvOnTileGrid,
  fetchSatelliteTextureCanvas,
  formatCardinalFromAzimuth,
  formatSolarHour,
  getApiKeyStatus,
  getEffectiveSlopeStats,
  getMaxTerrainElevation,
  getOpenTopoQuotaStatus,
  getRoofElevation,
  getTerrainElevation,
  isFieldCalibrationActive,
  isImageryLayerAvailable,
  isInUnitedStates,
  isSatelliteElevationSource,
  isSmallPlotForDem,
  localToGps,
  resolveElevationSourceId,
  shiftGpsByMeters,
  type ContourAnalysisResult,
  type ElevationSourceId,
  type FieldLevelPoint,
  type FlowAnalysisResult,
  type LocalFrame,
  type OpenTopoDatasetType,
  type PlotVertex,
  type Point2D,
  type PolygonMetrics,
  type RowAlignmentStatus,
  type SatelliteAlignmentOffset,
  type SatelliteImageryId,
  type SolarConfig,
  type SolarPositionResult,
  type StitchedSatelliteTexture,
  type TerrainObstacle,
  type TerrainSlopeConfig,
  type WaterLayerVisibility,
} from '../geo';
import type { PlantNode, PlantingLayoutResult } from '../layout';
import type { IrrigationDesignResult } from '../irrigation';
import type { CanopyClosureAudit, CropGrowthState } from '../agronomy';
import type {
  GuyWireAnchor,
  PostSpec,
  TrellisStructureSummary,
  WireSpan,
} from '../structure';
import { useI18n } from '../i18n';
import {
  LocalElevationImportSection,
  type LocalImportUiState,
} from './LocalElevationImportSection';
import { WaterLayersToolbar } from './WaterLayersToolbar';

export type CameraMode3D = 'orbit' | 'walk';
export type LodTier = 'high' | 'medium' | 'low';

interface PerfStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  lines: number;
  geometries: number;
  textures: number;
}

interface TrellisScene3DProps {
  vertices: PlotVertex[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  slopeConfig: TerrainSlopeConfig;
  onSelectElevationSource: (sourceId: ElevationSourceId) => void;
  onChangeSlopeConfig: (patch: Partial<TerrainSlopeConfig>) => void;
  onChangeDemSmoothing: (smoothing: number) => void;
  onFetchOpenTopoDem: (dataset: OpenTopoDatasetType) => void;
  onFetchUsgs3depDem: () => void;
  onUpdateFieldVertexElevation: (vertexId: string, elevationM: number) => void;
  onAddFieldInternalPoint: () => void;
  onUpdateFieldInternalPoint: (id: string, patch: Partial<FieldLevelPoint>) => void;
  onRemoveFieldInternalPoint: (id: string) => void;
  localImport: LocalImportUiState | null;
  localImportProgress: { pct: number; stage: string } | null;
  onImportLocalFile: (file: File) => void;
  onChangeLocalCrs: (crsCode: string) => void;
  onToggleLidarGroundOnly: (next: boolean) => void;
  onToggleLidarFilterOutliers: (next: boolean) => void;
  onClearLocalFile: () => void;
  onDownloadSampleXyz: () => void;
  onOpenApiKeys: () => void;
  demLoading?: boolean;
  demError?: string | null;
  demDownloadFallbackUrl?: string | null;
  apiKeyVersion?: number;
  openTopoQuotaVersion?: number;
  obstacles: TerrainObstacle[];
  solarConfig: SolarConfig;
  solarPos: SolarPositionResult;
  satAlignment: SatelliteAlignmentOffset;
  activeSatelliteId: SatelliteImageryId;
  onChangeSatelliteId: (id: SatelliteImageryId) => void;
  selectedPostId: string | null;
  onSelectPost: (postId: string | null) => void;
  isComputingWorker?: boolean;
  lastComputeMs?: number;
  // Capas de Agua y Relieve (Bloque 6)
  contourAnalysis?: ContourAnalysisResult;
  flowAnalysis?: FlowAnalysisResult;
  rowAlignment?: RowAlignmentStatus;
  waterLayers?: WaterLayerVisibility;
  onChangeWaterLayers?: (patch: Partial<WaterLayerVisibility>) => void;
  onAlignRowsToContour?: (recommendedAngleDeg: number) => void;
  // Red de Riego e Ingeniería Estructural (Bloque 7)
  irrigation?: IrrigationDesignResult;
  showIrrigationNetwork?: boolean;
  onToggleIrrigationNetwork?: () => void;
  unsafeSpanIds?: string[];
  unsafePostIds?: string[];
  // Línea de tiempo de crecimiento fenológico 3D (Bloque 8: Mes 0 a 24)
  growthMonth?: number;
  onChangeGrowthMonth?: (month: number) => void;
  growthState?: CropGrowthState;
  canopyAudit?: CanopyClosureAudit;
  onRegisterSnapshotCapture?: (captureFn: (() => string | null) | null) => void;
}

function getLodTier(activePlantCount: number): LodTier {
  if (activePlantCount < 300) return 'high';
  if (activePlantCount <= 2000) return 'medium';
  return 'low';
}

function nextPowerOfTwoCapacity(count: number): number {
  if (count <= 64) return 64;
  return Math.pow(2, Math.ceil(Math.log2(count)));
}

const LOD_LABELS: Record<LodTier, string> = {
  high: 'LOD Alto (<300)',
  medium: 'LOD Medio (300–2k)',
  low: 'LOD Masivo (>2k)',
};

/**
 * Sonda ligera de rendimiento WebGL (FPS, draw calls, geometrías y texturas) muestreada cada 500 ms.
 */
function PerformanceProbe({
  enabled,
  onReport,
}: {
  enabled: boolean;
  onReport: (stats: PerfStats) => void;
}) {
  const { gl } = useThree();
  const framesRef = useRef(0);
  const lastTimeRef = useRef(performance.now());

  useFrame(() => {
    if (!enabled) return;
    framesRef.current += 1;
    const now = performance.now();
    const elapsed = now - lastTimeRef.current;
    if (elapsed >= 500) {
      const fps = Math.round((framesRef.current * 1000) / elapsed);
      framesRef.current = 0;
      lastTimeRef.current = now;
      onReport({
        fps,
        drawCalls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        lines: gl.info.render.lines,
        geometries: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
      });
    }
  });

  return null;
}

/**
 * Puente de captura bajo demanda para el PDF Técnico (Bloque 9):
 * renderiza un frame justo antes de `toDataURL('image/png')` para evitar imágenes negras
 * sin activar `preserveDrawingBuffer` de forma permanente.
 */
function SnapshotCaptureBridge({
  onRegister,
}: {
  onRegister?: (captureFn: (() => string | null) | null) => void;
}) {
  const { gl, scene, camera } = useThree();

  useEffect(() => {
    if (!onRegister) return;
    onRegister(() => {
      try {
        gl.render(scene, camera);
        return gl.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    });
    return () => onRegister(null);
  }, [camera, gl, onRegister, scene]);

  return null;
}

/**
 * Subdivide triángulos por puntos medios para que cualquier polígono N-vértices
 * (convexo o cóncavo) tenga vértices interiores reales que sigan el relieve DEM 1:1.
 */
function subdivideFlatTriangles(source: THREE.BufferGeometry, levels: number): THREE.BufferGeometry {
  const nonIndexed = source.index ? source.toNonIndexed() : source.clone();
  let coords = Array.from(nonIndexed.attributes.position.array as Float32Array);
  nonIndexed.dispose();

  for (let lv = 0; lv < levels; lv++) {
    // Limitar crecimiento en polígonos de muchos vértices para mantener 60 FPS
    if (coords.length / 9 > 260) break;
    const next: number[] = [];
    for (let i = 0; i < coords.length; i += 9) {
      const ax = coords[i], ay = coords[i + 1], az = coords[i + 2];
      const bx = coords[i + 3], by = coords[i + 4], bz = coords[i + 5];
      const cx = coords[i + 6], cy = coords[i + 7], cz = coords[i + 8];

      const abx = (ax + bx) * 0.5, aby = (ay + by) * 0.5, abz = (az + bz) * 0.5;
      const bcx = (bx + cx) * 0.5, bcy = (by + cy) * 0.5, bcz = (bz + cz) * 0.5;
      const cax = (cx + ax) * 0.5, cay = (cy + ay) * 0.5, caz = (cz + az) * 0.5;

      next.push(
        ax, ay, az, abx, aby, abz, cax, cay, caz,
        abx, aby, abz, bx, by, bz, bcx, bcy, bcz,
        cax, cay, caz, bcx, bcy, bcz, cx, cy, cz,
        abx, aby, abz, bcx, bcy, bcz, cax, cay, caz,
      );
    }
    coords = next;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
  return out;
}

/**
 * Terreno 3D a escala vertical estricta 1:1 (1 unidad Three.js = 1 metro real),
 * con Textura Satelital opcional (CanvasTexture) y limpieza .dispose().
 */
function PlotTerrainMesh({
  vertices,
  centroid,
  frame,
  slopeConfig,
  showUnderground,
  satTexture,
  satData,
  satAlignment,
  enableShadows,
}: {
  vertices: PlotVertex[];
  centroid: Point2D;
  frame: LocalFrame;
  slopeConfig: TerrainSlopeConfig;
  showUnderground: boolean;
  satTexture: THREE.CanvasTexture | null;
  satData: StitchedSatelliteTexture | null;
  satAlignment: SatelliteAlignmentOffset;
  enableShadows: boolean;
}) {
  const activeSource = resolveElevationSourceId(slopeConfig);
  const isFieldCal = isFieldCalibrationActive(slopeConfig);
  const isSatDem = isSatelliteElevationSource(activeSource) && Boolean(slopeConfig.demGrid);
  const needsFineMesh = isSatDem || isFieldCal;

  const { plotGeo, meadowGeo, satPatchGeo } = useMemo(() => {
    let pGeo: THREE.BufferGeometry | null = null;
    if (vertices.length >= 3) {
      const shape = new THREE.Shape();
      // Shape vive en XY; tras rotateX(-PI/2), (x, -y, 0) -> (x, 0, +y) correspondiendo 1:1 a (local.x, local.y)
      shape.moveTo(vertices[0].pos.x, -vertices[0].pos.y);
      for (let i = 1; i < vertices.length; i++) {
        shape.lineTo(vertices[i].pos.x, -vertices[i].pos.y);
      }
      shape.closePath();
      const rawShapeGeo = new THREE.ShapeGeometry(shape, 1);
      rawShapeGeo.rotateX(-Math.PI / 2);
      const sg = subdivideFlatTriangles(rawShapeGeo, needsFineMesh ? 3 : 2);
      rawShapeGeo.dispose();

      const posAttr = sg.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vz = posAttr.getZ(i);
        const elev = getTerrainElevation({ x: vx, y: vz }, centroid, frame, slopeConfig);
        posAttr.setY(i, elev);
      }
      posAttr.needsUpdate = true;
      sg.computeVertexNormals();
      pGeo = sg;
    }

    const segs = needsFineMesh ? 40 : 20;
    const mGeo = new THREE.PlaneGeometry(160, 160, segs, segs);
    mGeo.rotateX(-Math.PI / 2);
    const mPos = mGeo.attributes.position;
    for (let i = 0; i < mPos.count; i++) {
      const vx = mPos.getX(i) + centroid.x;
      const vz = mPos.getZ(i) + centroid.y;
      const elev = getTerrainElevation({ x: vx, y: vz }, centroid, frame, slopeConfig) - 0.045;
      mPos.setXYZ(i, vx, elev, vz);
    }
    mPos.needsUpdate = true;
    mGeo.computeVertexNormals();

    let patchGeo: THREE.BufferGeometry | null = null;
    if (satData) {
      const pSegs = isSatDem ? 32 : 20;
      const pg = new THREE.PlaneGeometry(72, 72, pSegs, pSegs);
      pg.rotateX(-Math.PI / 2);
      const pPos = pg.attributes.position;
      const pUvs = new Float32Array(pPos.count * 2);
      for (let i = 0; i < pPos.count; i++) {
        const vx = pPos.getX(i) + centroid.x;
        const vz = pPos.getZ(i) + centroid.y;
        const elev = getTerrainElevation({ x: vx, y: vz }, centroid, frame, slopeConfig) - 0.01;
        pPos.setXYZ(i, vx, elev, vz);
        const gps = shiftGpsByMeters(localToGps({ x: vx, y: vz }, frame), satAlignment, frame);
        const uv = computeVertexUvOnTileGrid(gps, satData.grid);
        pUvs[i * 2] = uv.u;
        pUvs[i * 2 + 1] = uv.v;
      }
      pPos.needsUpdate = true;
      pg.setAttribute('uv', new THREE.BufferAttribute(pUvs, 2));
      pg.computeVertexNormals();
      patchGeo = pg;
    }

    return { plotGeo: pGeo, meadowGeo: mGeo, satPatchGeo: patchGeo };
  }, [centroid, frame, isSatDem, needsFineMesh, satAlignment, satData, slopeConfig, vertices]);

  useEffect(() => {
    return () => {
      plotGeo?.dispose();
      meadowGeo.dispose();
      satPatchGeo?.dispose();
    };
  }, [meadowGeo, plotGeo, satPatchGeo]);

  return (
    <group>
      <mesh geometry={meadowGeo} receiveShadow={enableShadows}>
        <meshStandardMaterial
          color="#6d9258"
          roughness={0.95}
          transparent={showUnderground}
          opacity={showUnderground ? 0.32 : 1}
        />
      </mesh>

      {satTexture && satPatchGeo ? (
        <mesh geometry={satPatchGeo} receiveShadow={enableShadows}>
          <meshStandardMaterial
            key="sat-terrain-mat"
            map={satTexture}
            roughness={0.92}
            transparent={showUnderground}
            opacity={showUnderground ? 0.45 : 1}
          />
        </mesh>
      ) : (
        plotGeo && (
          <mesh geometry={plotGeo} receiveShadow={enableShadows}>
            <meshStandardMaterial
              key="soil-terrain-mat"
              color="#6b5139"
              roughness={0.92}
              transparent={showUnderground}
              opacity={showUnderground ? 0.45 : 1}
            />
          </mesh>
        )
      )}
    </group>
  );
}

/**
 * UN SOLO THREE.InstancedMesh para TODOS los postes (esquinas, cabeceras, perimetrales e internos),
 * diferenciados por matriz de escala y instanceColor.
 */
function PostsInstancedMesh({
  posts,
  selectedPostId,
  unsafePostSet,
  lod,
  onSelectPost,
}: {
  posts: PostSpec[];
  selectedPostId: string | null;
  unsafePostSet: Set<string>;
  lod: LodTier;
  onSelectPost: (id: string) => void;
}) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const capacity = nextPowerOfTwoCapacity(posts.length);

  const geometry = useMemo(() => {
    const radialSegments = lod === 'high' ? 10 : lod === 'medium' ? 6 : 5;
    return new THREE.CylinderGeometry(0.92, 1.0, 1.0, radialSegments);
  }, [lod]);

  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.84 }),
    [],
  );

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    mesh.count = posts.length;
    for (let i = 0; i < posts.length; i++) {
      const post = posts[i];
      const isHeavy = post.role === 'corner' || post.role === 'header';
      const radius = isHeavy ? 0.082 : post.role === 'perimeter' ? 0.066 : 0.056;
      const topCapY = post.roofY + 0.08;
      const bottomY = post.groundY - post.embedDepthM;
      const totalH = Math.max(0.5, topCapY - bottomY);
      const centerY = (topCapY + bottomY) * 0.5;

      dummy.position.set(post.pos.x, centerY, post.pos.y);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(radius, totalH, radius);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      if (post.status === 'critical' || unsafePostSet.has(post.id)) {
        color.set('#dc2626');
      } else if (post.id === selectedPostId) {
        color.set('#d97706');
      } else if (post.status === 'warning') {
        color.set('#b45309');
      } else if (isHeavy) {
        color.set('#3b2213');
      } else if (post.role === 'perimeter') {
        color.set('#5c3820');
      } else {
        color.set('#7a5233');
      }
      mesh.setColorAt(i, color);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [posts, selectedPostId, unsafePostSet, capacity, geometry]);

  if (posts.length === 0) return null;

  return (
    <instancedMesh
      key={`posts-${capacity}`}
      ref={meshRef}
      args={[geometry, material, capacity]}
      castShadow={lod !== 'low'}
      receiveShadow={lod === 'high'}
      frustumCulled={false}
      onClick={(e) => {
        e.stopPropagation();
        if (e.instanceId !== undefined && posts[e.instanceId]) {
          onSelectPost(posts[e.instanceId].id);
        }
      }}
    />
  );
}

/**
 * UN SOLO THREE.InstancedMesh para todos los anclajes/muertos de tensores en el terreno.
 */
function AnchorsInstancedMesh({
  anchors,
  getGroundYAt,
  lod,
}: {
  anchors: GuyWireAnchor[];
  getGroundYAt: (p: Point2D) => number;
  lod: LodTier;
}) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const capacity = nextPowerOfTwoCapacity(anchors.length);

  const geometry = useMemo(() => new THREE.BoxGeometry(0.18, 0.14, 0.18), []);
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.9 }),
    [],
  );

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    mesh.count = anchors.length;

    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const gy = getGroundYAt(a.anchorPos);
      dummy.position.set(a.anchorPos.x, gy + 0.06, a.anchorPos.y);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [anchors, capacity, getGroundYAt]);

  if (anchors.length === 0) return null;

  return (
    <instancedMesh
      key={`anchors-${capacity}`}
      ref={meshRef}
      args={[geometry, material, capacity]}
      castShadow={lod === 'high'}
      frustumCulled={false}
    />
  );
}

/**
 * InstancedMesh unificados para las plantas:
 * 1) Un solo InstancedMesh para TODOS los tallos/guías trepadores.
 * 2) Un solo InstancedMesh para TODAS las copas (color por cultivo o alerta de sombra).
 * 3) En LOD Alto (<300 plantas): un solo InstancedMesh adicional para frutos colgando.
 */
function PlantsInstancedLayer({
  plants,
  plantingConfig,
  getGroundYAt,
  getRoofYAt,
  lod,
  growthState,
}: {
  plants: PlantNode[];
  plantingConfig: PlantingLayoutResult['config'];
  getGroundYAt: (p: Point2D) => number;
  getRoofYAt: (p: Point2D) => number;
  lod: LodTier;
  growthState?: CropGrowthState;
}) {
  const activePlants = useMemo(() => plants.filter((p) => p.active), [plants]);
  const supportSystem = plantingConfig.supportSystem ?? 'trellis';
  const isTrellis = supportSystem === 'trellis';
  const isEspaldera = supportSystem === 'espaldera';
  const isOpenField = supportSystem === 'open_field';
  const isOrchard = supportSystem === 'orchard_none';
  const canopyR = Math.max(0.28, Math.min(1.6, plantingConfig.canopyRadiusM * 0.78));
  const targetPlantH = plantingConfig.plantHeightM ?? 2.1;
  const stemRef = useRef<THREE.InstancedMesh | null>(null);
  const canopyRef = useRef<THREE.InstancedMesh | null>(null);
  const fruitRef = useRef<THREE.InstancedMesh | null>(null);

  const capacity = nextPowerOfTwoCapacity(activePlants.length);
  const fruitCapacity = nextPowerOfTwoCapacity(activePlants.length * 3);

  const stemGeo = useMemo(() => {
    const segs = lod === 'high' ? 6 : 4;
    return new THREE.CylinderGeometry(0.014, 0.022, 1.0, segs);
  }, [lod]);

  const canopyGeo = useMemo(() => {
    if (lod === 'high') return new THREE.IcosahedronGeometry(1.0, 1);
    if (lod === 'medium') return new THREE.DodecahedronGeometry(1.0, 0);
    return new THREE.OctahedronGeometry(1.0, 0);
  }, [lod]);

  const fruitGeo = useMemo(() => new THREE.SphereGeometry(0.055, 7, 7), []);

  const stemMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.86 }),
    [],
  );

  const canopyMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.85,
        transparent: lod === 'high',
        opacity: lod === 'high' ? 0.86 : 1.0,
      }),
    [lod],
  );

  const fruitMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35 }),
    [],
  );

  useEffect(() => () => stemGeo.dispose(), [stemGeo]);
  useEffect(() => () => canopyGeo.dispose(), [canopyGeo]);
  useEffect(() => () => fruitGeo.dispose(), [fruitGeo]);
  useEffect(() => () => stemMat.dispose(), [stemMat]);
  useEffect(() => () => canopyMat.dispose(), [canopyMat]);
  useEffect(() => () => fruitMat.dispose(), [fruitMat]);

  useEffect(() => {
    const stemMesh = stemRef.current;
    const canopyMesh = canopyRef.current;
    const fruitMesh = fruitRef.current;
    if (!stemMesh || !canopyMesh) return;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    const stemFactor = growthState?.stemHeightFactor ?? 1.0;
    const spreadFactor = growthState?.canopySpreadFactor ?? 1.0;
    const fruitFactor = growthState?.fruitLoadFactor ?? 1.0;
    const showFruits = lod === 'high' && fruitFactor > 0.15;

    stemMesh.count = activePlants.length;
    canopyMesh.count = activePlants.length;
    if (fruitMesh) {
      fruitMesh.count = showFruits ? activePlants.length * 3 : 0;
    }

    for (let i = 0; i < activePlants.length; i++) {
      const pl = activePlants[i];
      const gy = getGroundYAt(pl.pos);
      const ry = isTrellis || isEspaldera ? getRoofYAt(pl.pos) : gy + targetPlantH;
      const spanH = Math.max(0.4, ry - gy);
      const isMaracuya = pl.species === 'maracuya';
      const isSplitBlocks = plantingConfig.cropZoneMode === 'split_blocks';

      // Tallo / guía trepadora escalada dinámicamente del Mes 0 (~24 cm) al Mes 24 (100%)
      const adultStemH = isOpenField ? spanH * 0.55 : isOrchard ? spanH * 0.65 : spanH;
      const stemH = Math.max(0.22, 0.22 + (adultStemH - 0.22) * stemFactor);
      const baseStemXZ = isOrchard ? 3.2 : isOpenField ? 0.9 : 1.0;
      const stemScaleXZ = baseStemXZ * (0.45 + 0.55 * stemFactor);
      dummy.position.set(pl.pos.x, gy + stemH * 0.5, pl.pos.y);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(stemScaleXZ, stemH, stemScaleXZ);
      dummy.updateMatrix();
      stemMesh.setMatrixAt(i, dummy.matrix);
      color.set(isOrchard ? '#5c3a21' : isMaracuya ? '#3f7d20' : '#2d6a3e');
      stemMesh.setColorAt(i, color);

      // Copa escalada por spreadFactor: en enredaderas trepa hasta el alambre y luego se extiende por el techo
      const effectiveCanopyR = Math.max(0.14, canopyR * spreadFactor);
      const climbingOnTwine = (isTrellis || isEspaldera) && stemFactor < 0.85;
      const adultCanopyY = isTrellis
        ? ry + 0.04
        : isEspaldera
          ? gy + spanH * 0.72
          : isOpenField
            ? gy + stemH * 1.15
            : gy + stemH * 1.12;
      const canopyY = climbingOnTwine ? gy + stemH + 0.06 : adultCanopyY;
      const canopyScaleY = climbingOnTwine
        ? Math.max(0.16, effectiveCanopyR * 0.95)
        : isTrellis
          ? 0.14 + 0.12 * spreadFactor
          : isEspaldera
            ? effectiveCanopyR * 0.75
            : isOpenField
              ? effectiveCanopyR * 0.95
              : effectiveCanopyR * 0.85;
      dummy.position.set(pl.pos.x, canopyY, pl.pos.y);
      dummy.rotation.set(0, (i * 1.17) % Math.PI, 0);
      dummy.scale.set(effectiveCanopyR, canopyScaleY, effectiveCanopyR);
      dummy.updateMatrix();
      canopyMesh.setMatrixAt(i, dummy.matrix);

      if (pl.overlapSeverity === 'danger' && spreadFactor >= 0.75) {
        color.set('#dc2626');
      } else if (pl.overlapSeverity === 'warning' && spreadFactor >= 0.75) {
        color.set('#f59e0b');
      } else if (!isSplitBlocks && plantingConfig.cropColorHex) {
        color.set(plantingConfig.cropColorHex);
      } else if (isMaracuya) {
        color.set('#228b3b');
      } else {
        color.set('#5b4b8a');
      }
      canopyMesh.setColorAt(i, color);

      // Frutos visibles únicamente cuando fruitLoadFactor > 0.15 (en LOD Alto)
      if (fruitMesh && showFruits) {
        const fruitColor =
          growthState?.fruitColorHex ??
          (!isSplitBlocks && plantingConfig.fruitColorHex
            ? plantingConfig.fruitColorHex
            : isMaracuya
              ? '#facc15'
              : '#fb923c');
        color.set(fruitColor);
        const fR = Math.max(0.12, effectiveCanopyR * 0.36);
        const fY = isTrellis ? ry - 0.14 : canopyY - canopyScaleY * 0.18;
        const fScale = (isOpenField ? 0.72 : 1.0) * (0.45 + 0.55 * fruitFactor);
        const offsets: [number, number, number][] = [
          [fR, fY, fR * 0.6],
          [-fR * 0.9, fY - 0.02, -fR * 0.7],
          [fR * 0.25, fY - 0.01, -fR],
        ];
        for (let f = 0; f < 3; f++) {
          const idx = i * 3 + f;
          dummy.position.set(pl.pos.x + offsets[f][0], offsets[f][1], pl.pos.y + offsets[f][2]);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(fScale, fScale, fScale);
          dummy.updateMatrix();
          fruitMesh.setMatrixAt(idx, dummy.matrix);
          fruitMesh.setColorAt(idx, color);
        }
      }
    }

    stemMesh.instanceMatrix.needsUpdate = true;
    if (stemMesh.instanceColor) stemMesh.instanceColor.needsUpdate = true;
    stemMesh.computeBoundingSphere();

    canopyMesh.instanceMatrix.needsUpdate = true;
    if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
    canopyMesh.computeBoundingSphere();

    if (fruitMesh && showFruits) {
      fruitMesh.instanceMatrix.needsUpdate = true;
      if (fruitMesh.instanceColor) fruitMesh.instanceColor.needsUpdate = true;
      fruitMesh.computeBoundingSphere();
    }
  }, [
    activePlants,
    canopyGeo,
    canopyR,
    capacity,
    fruitCapacity,
    getGroundYAt,
    getRoofYAt,
    growthState?.canopySpreadFactor,
    growthState?.fruitColorHex,
    growthState?.fruitLoadFactor,
    growthState?.stemHeightFactor,
    isEspaldera,
    isOpenField,
    isOrchard,
    isTrellis,
    lod,
    plantingConfig.cropColorHex,
    plantingConfig.cropZoneMode,
    plantingConfig.fruitColorHex,
    stemGeo,
    targetPlantH,
  ]);

  if (activePlants.length === 0) return null;

  return (
    <group>
      <instancedMesh
        key={`stems-${capacity}`}
        ref={stemRef}
        args={[stemGeo, stemMat, capacity]}
        castShadow={lod === 'high'}
        frustumCulled={false}
      />
      <instancedMesh
        key={`canopies-${capacity}-${lod}`}
        ref={canopyRef}
        args={[canopyGeo, canopyMat, capacity]}
        castShadow={lod === 'high'}
        receiveShadow={lod === 'high'}
        frustumCulled={false}
      />
      {lod === 'high' && (
        <instancedMesh
          key={`fruits-${fruitCapacity}`}
          ref={fruitRef}
          args={[fruitGeo, fruitMat, fruitCapacity]}
          frustumCulled={false}
        />
      )}
    </group>
  );
}

/**
 * Unifica TODO el cableado superior y tensores en EXACTAMENTE 2 objetos THREE.LineSegments:
 * 1) Alambres principales calibre 12 (con pandeo rojo en tramos críticos) + tensores diagonales.
 * 2) Malla secundaria calibre 14/16 formando el techo cada 60 cm.
 */
function BatchedWiresLayer({
  primaryWires,
  anchors,
  secondaryWires,
  unsafeSpanSet,
  getGroundYAt,
  getRoofYAt,
}: {
  primaryWires: WireSpan[];
  anchors: GuyWireAnchor[];
  secondaryWires: WireSpan[];
  unsafeSpanSet: Set<string>;
  getGroundYAt: (p: Point2D) => number;
  getRoofYAt: (p: Point2D) => number;
}) {
  // LineSegments #1: Cables principales cal. 12 + tensores con colores por vértice
  const primaryAndGuysGeo = useMemo(() => {
    const positions: number[] = [];
    const colors: number[] = [];
    const tmpColor = new THREE.Color();

    const pushSeg = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      hex: string,
    ) => {
      positions.push(ax, ay, az, bx, by, bz);
      tmpColor.set(hex);
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b, tmpColor.r, tmpColor.g, tmpColor.b);
    };

    for (let i = 0; i < primaryWires.length; i++) {
      const sp = primaryWires[i];
      const fromY = getRoofYAt(sp.from);
      const toY = getRoofYAt(sp.to);

      if (sp.status === 'critical' || unsafeSpanSet.has(sp.id)) {
        // 4 subsegmentos parabólicos rojos para mostrar pandeo crítico
        const segs = 4;
        const sag = 0.17;
        for (let k = 0; k < segs; k++) {
          const t0 = k / segs;
          const t1 = (k + 1) / segs;
          const y0 = fromY + (toY - fromY) * t0 - 4 * sag * t0 * (1 - t0);
          const y1 = fromY + (toY - fromY) * t1 - 4 * sag * t1 * (1 - t1);
          pushSeg(
            sp.from.x + (sp.to.x - sp.from.x) * t0,
            y0,
            sp.from.y + (sp.to.y - sp.from.y) * t0,
            sp.from.x + (sp.to.x - sp.from.x) * t1,
            y1,
            sp.from.y + (sp.to.y - sp.from.y) * t1,
            '#ef4444',
          );
        }
      } else {
        const hex = sp.status === 'warning' ? '#f59e0b' : '#334155';
        pushSeg(sp.from.x, fromY, sp.from.y, sp.to.x, toY, sp.to.y, hex);
      }
    }

    // Tensores diagonales incluidos en el mismo LineSegments #1
    for (let i = 0; i < anchors.length; i++) {
      const anc = anchors[i];
      const attachY = getRoofYAt(anc.postPos) - 0.12;
      const anchorY = getGroundYAt(anc.anchorPos) + 0.05;
      pushSeg(
        anc.postPos.x,
        attachY,
        anc.postPos.y,
        anc.anchorPos.x,
        anchorY,
        anc.anchorPos.y,
        '#1e293b',
      );
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return geom;
  }, [anchors, getGroundYAt, getRoofYAt, primaryWires, unsafeSpanSet]);

  // LineSegments #2: Malla secundaria calibre 14/16 del techo cada 60 cm
  const secondaryMeshGeo = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    const positions = new Float32Array(secondaryWires.length * 6);
    for (let i = 0; i < secondaryWires.length; i++) {
      const w = secondaryWires[i];
      const base = i * 6;
      positions[base] = w.from.x;
      positions[base + 1] = getRoofYAt(w.from) + 0.012;
      positions[base + 2] = w.from.y;
      positions[base + 3] = w.to.x;
      positions[base + 4] = getRoofYAt(w.to) + 0.012;
      positions[base + 5] = w.to.y;
    }
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geom;
  }, [getRoofYAt, secondaryWires]);

  const primaryMat = useMemo(() => new THREE.LineBasicMaterial({ vertexColors: true }), []);
  const secondaryMat = useMemo(
    () => new THREE.LineBasicMaterial({ color: '#64748b', transparent: true, opacity: 0.52 }),
    [],
  );

  useEffect(() => () => primaryAndGuysGeo.dispose(), [primaryAndGuysGeo]);
  useEffect(() => () => secondaryMeshGeo.dispose(), [secondaryMeshGeo]);
  useEffect(() => () => primaryMat.dispose(), [primaryMat]);
  useEffect(() => () => secondaryMat.dispose(), [secondaryMat]);

  return (
    <group>
      <lineSegments geometry={primaryAndGuysGeo} material={primaryMat} />
      {secondaryWires.length > 0 && (
        <lineSegments geometry={secondaryMeshGeo} material={secondaryMat} />
      )}
    </group>
  );
}

function PostLabelSprite({
  text,
  bgColor,
  position,
}: {
  text: string;
  bgColor: string;
  position: [number, number, number];
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bgColor;
      ctx.beginPath();
      ctx.roundRect(8, 8, 240, 48, 14);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 26px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 128, 33);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }, [bgColor, text]);

  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <sprite position={position} scale={[1.8, 0.45, 1]}>
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
}

function ObstacleMesh3D({
  obstacle,
  groundY,
  castShadow,
}: {
  obstacle: TerrainObstacle;
  groundY: number;
  castShadow: boolean;
}) {
  if (obstacle.kind === 'tree') {
    const trunkH = Math.max(2.2, obstacle.heightM * 0.55);
    const crownR = Math.max(1.0, obstacle.radiusM * 0.95);
    return (
      <group position={[obstacle.pos.x, groundY, obstacle.pos.y]}>
        <mesh position={[0, trunkH * 0.5, 0]} castShadow={castShadow}>
          <cylinderGeometry args={[0.14, 0.22, trunkH, 7]} />
          <meshStandardMaterial color="#5c3a21" roughness={0.95} />
        </mesh>
        <mesh position={[0, trunkH + crownR * 0.65, 0]} castShadow={castShadow}>
          <dodecahedronGeometry args={[crownR, 1]} />
          <meshStandardMaterial color="#166534" roughness={0.85} />
        </mesh>
      </group>
    );
  }

  if (obstacle.kind === 'rock') {
    const rockR = Math.max(0.45, obstacle.radiusM * 0.72);
    return (
      <group position={[obstacle.pos.x, groundY, obstacle.pos.y]}>
        <mesh position={[0, rockR * 0.38, 0]} scale={[1.15, 0.65, 0.95]} castShadow={castShadow}>
          <dodecahedronGeometry args={[rockR, 0]} />
          <meshStandardMaterial color="#64748b" roughness={0.92} />
        </mesh>
      </group>
    );
  }

  return (
    <group position={[obstacle.pos.x, groundY + 0.03, obstacle.pos.y]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[obstacle.radiusM, 20]} />
        <meshStandardMaterial
          color="#0284c7"
          roughness={0.18}
          metalness={0.25}
          transparent
          opacity={0.58}
        />
      </mesh>
    </group>
  );
}

/**
 * Capa 3D memoizada de Hidrología y Relieve (Bloque 6):
 * - Curvas de nivel en 1 solo THREE.LineSegments.
 * - Flechas de escorrentía D8 en 1 solo THREE.LineSegments.
 * - Mapa de calor de encharcamiento en 1 solo BufferGeometry con colores por vértice + zanjas + halos en plantas afectadas.
 * Nunca recalcula por frame y libera geometrías/materiales con .dispose().
 */
function HydrologyLayer3D({
  contourAnalysis,
  flowAnalysis,
  waterLayers,
  getGroundYAt,
}: {
  contourAnalysis?: ContourAnalysisResult;
  flowAnalysis?: FlowAnalysisResult;
  waterLayers?: WaterLayerVisibility;
  getGroundYAt: (p: Point2D) => number;
}) {
  // 1. Curvas de nivel (LineSegments)
  const contoursGeo = useMemo(() => {
    if (!waterLayers?.showContours || !contourAnalysis || contourAnalysis.isFlatTerrain) {
      return null;
    }
    const positions: number[] = [];
    const colors: number[] = [];
    const majorCol = new THREE.Color('#f59e0b');
    const minorCol = new THREE.Color('#fde68a');

    for (const ctr of contourAnalysis.contours) {
      const col = ctr.isMajor ? majorCol : minorCol;
      for (let i = 0; i < ctr.points.length - 1; i++) {
        const a = ctr.points[i];
        const b = ctr.points[i + 1];
        positions.push(a.x, a.relativeY + 0.04, a.z, b.x, b.relativeY + 0.04, b.z);
        colors.push(col.r, col.g, col.b, col.r, col.g, col.b);
      }
    }
    if (positions.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return g;
  }, [contourAnalysis, waterLayers?.showContours]);

  // 2. Vectores de escorrentía D8 (flechas celestes en LineSegments)
  const flowGeo = useMemo(() => {
    if (!waterLayers?.showFlowVectors || !flowAnalysis || flowAnalysis.isFlatTerrain) {
      return null;
    }
    const positions: number[] = [];
    for (const fv of flowAnalysis.flowVectors) {
      const lenM = 0.85 + fv.intensity * 1.1;
      const sx = fv.x - fv.dx * lenM * 0.35;
      const sz = fv.y - fv.dy * lenM * 0.35;
      const tx = fv.x + fv.dx * lenM * 0.65;
      const tz = fv.y + fv.dy * lenM * 0.65;
      const sy = getGroundYAt({ x: sx, y: sz }) + 0.07;
      const ty = getGroundYAt({ x: tx, y: tz }) + 0.07;

      // Eje de la flecha
      positions.push(sx, sy, sz, tx, ty, tz);

      // Punta de flecha (2 alas)
      const headLen = Math.min(0.42, lenM * 0.34);
      const px = -fv.dy;
      const pz = fv.dx;
      const lx = tx - fv.dx * headLen + px * headLen * 0.5;
      const lz = tz - fv.dy * headLen + pz * headLen * 0.5;
      const rx = tx - fv.dx * headLen - px * headLen * 0.5;
      const rz = tz - fv.dy * headLen - pz * headLen * 0.5;
      const ly = getGroundYAt({ x: lx, y: lz }) + 0.07;
      const ry = getGroundYAt({ x: rx, y: rz }) + 0.07;
      positions.push(tx, ty, tz, lx, ly, lz, tx, ty, tz, rx, ry, rz);
    }
    if (positions.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return g;
  }, [flowAnalysis, getGroundYAt, waterLayers?.showFlowVectors]);

  // 3. Celdas de encharcamiento + zanjas sugeridas + halos de alerta en plantas afectadas
  const { heatGeo, trenchGeo, plantHalosGeo } = useMemo(() => {
    if (!waterLayers?.showWaterlogging || !flowAnalysis || flowAnalysis.isFlatTerrain) {
      return { heatGeo: null, trenchGeo: null, plantHalosGeo: null };
    }

    // Quads de calor de encharcamiento (2 triángulos por celda)
    const hPos: number[] = [];
    const hCol: number[] = [];
    const highCol = new THREE.Color('#ef4444');
    const medCol = new THREE.Color('#2563eb');
    const lowCol = new THREE.Color('#38bdf8');

    for (const cell of flowAnalysis.waterloggingCells) {
      const col = cell.risk === 'high' ? highCol : cell.risk === 'medium' ? medCol : lowCol;
      const [c0, c1, c2, c3] = cell.cornersLocal;
      const y0 = getGroundYAt(c0) + 0.03;
      const y1 = getGroundYAt(c1) + 0.03;
      const y2 = getGroundYAt(c2) + 0.03;
      const y3 = getGroundYAt(c3) + 0.03;

      hPos.push(
        c0.x, y0, c0.y, c2.x, y2, c2.y, c1.x, y1, c1.y,
        c0.x, y0, c0.y, c3.x, y3, c3.y, c2.x, y2, c2.y,
      );
      for (let k = 0; k < 6; k++) hCol.push(col.r, col.g, col.b);
    }

    let hGeo: THREE.BufferGeometry | null = null;
    if (hPos.length > 0) {
      hGeo = new THREE.BufferGeometry();
      hGeo.setAttribute('position', new THREE.Float32BufferAttribute(hPos, 3));
      hGeo.setAttribute('color', new THREE.Float32BufferAttribute(hCol, 3));
      hGeo.computeVertexNormals();
    }

    // Zanjas de drenaje sugeridas (segmentos punteados alternados en 3D)
    const tPos: number[] = [];
    for (const trench of flowAnalysis.drainageTrenches) {
      for (let i = 0; i < trench.points3D.length - 1; i++) {
        const a = trench.points3D[i];
        const b = trench.points3D[i + 1];
        // Subdividir en 2 micro-guiones para efecto punteado limpio
        const mx = a.x + (b.x - a.x) * 0.65;
        const my = a.y + (b.y - a.y) * 0.65;
        const mz = a.z + (b.z - a.z) * 0.65;
        tPos.push(a.x, a.y + 0.03, a.z, mx, my + 0.03, mz);
      }
    }
    let trGeo: THREE.BufferGeometry | null = null;
    if (tPos.length > 0) {
      trGeo = new THREE.BufferGeometry();
      trGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    }

    // Halos rojos de alerta alrededor de plantas en riesgo radicular
    const rPos: number[] = [];
    const ringSegs = 14;
    const radius = 0.68;
    for (const pr of flowAnalysis.plantRisks) {
      const gy = getGroundYAt(pr.pos) + 0.07;
      for (let s = 0; s < ringSegs; s++) {
        const a0 = (s / ringSegs) * Math.PI * 2;
        const a1 = ((s + 1) / ringSegs) * Math.PI * 2;
        rPos.push(
          pr.pos.x + Math.cos(a0) * radius, gy, pr.pos.y + Math.sin(a0) * radius,
          pr.pos.x + Math.cos(a1) * radius, gy, pr.pos.y + Math.sin(a1) * radius,
        );
      }
    }
    let pGeo: THREE.BufferGeometry | null = null;
    if (rPos.length > 0) {
      pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
    }

    return { heatGeo: hGeo, trenchGeo: trGeo, plantHalosGeo: pGeo };
  }, [flowAnalysis, getGroundYAt, waterLayers?.showWaterlogging]);

  useEffect(() => () => contoursGeo?.dispose(), [contoursGeo]);
  useEffect(() => () => flowGeo?.dispose(), [flowGeo]);
  useEffect(() => () => heatGeo?.dispose(), [heatGeo]);
  useEffect(() => () => trenchGeo?.dispose(), [trenchGeo]);
  useEffect(() => () => plantHalosGeo?.dispose(), [plantHalosGeo]);

  return (
    <group>
      {contoursGeo && (
        <lineSegments geometry={contoursGeo}>
          <lineBasicMaterial vertexColors transparent opacity={0.92} />
        </lineSegments>
      )}
      {flowGeo && (
        <lineSegments geometry={flowGeo}>
          <lineBasicMaterial color="#38bdf8" transparent opacity={0.92} />
        </lineSegments>
      )}
      {heatGeo && (
        <mesh geometry={heatGeo}>
          <meshBasicMaterial
            vertexColors
            transparent
            opacity={0.44}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}
      {trenchGeo && (
        <lineSegments geometry={trenchGeo}>
          <lineBasicMaterial color="#0284c7" transparent opacity={0.95} />
        </lineSegments>
      )}
      {plantHalosGeo && (
        <lineSegments geometry={plantHalosGeo}>
          <lineBasicMaterial color="#ef4444" transparent opacity={0.95} />
        </lineSegments>
      )}
    </group>
  );
}

/**
 * Capa 3D memoizada de Red de Riego por Goteo (Bloque 7):
 * - Tanque cilíndrico elevado sobre torre metálica a `tankElevationMeters`.
 * - Tubería matriz en azul intenso (#1d4ed8) y laterales en azul cielo (#38bdf8).
 * - Goteros en InstancedMesh con limpieza .dispose().
 */
function IrrigationLayer3D({
  irrigation,
  visible,
  getGroundYAt,
}: {
  irrigation?: IrrigationDesignResult;
  visible: boolean;
  getGroundYAt: (p: Point2D) => number;
}) {
  const emitterMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const emitters = visible && irrigation ? irrigation.emitters : [];
  const emitterCapacity = nextPowerOfTwoCapacity(emitters.length);

  const emitterGeo = useMemo(() => new THREE.CylinderGeometry(0.055, 0.055, 0.05, 6), []);
  const emitterMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.35 }),
    [],
  );

  const { mainGeo, lateralGeo } = useMemo(() => {
    if (!visible || !irrigation) return { mainGeo: null, lateralGeo: null };

    const mPos: number[] = [];
    const pushPoly = (pts: Point2D[], liftY: number, target: number[]) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const steps = Math.max(1, Math.min(12, Math.ceil(dist / 2.5)));
        for (let s = 0; s < steps; s++) {
          const t0 = s / steps;
          const t1 = (s + 1) / steps;
          const x0 = a.x + (b.x - a.x) * t0;
          const z0 = a.y + (b.y - a.y) * t0;
          const x1 = a.x + (b.x - a.x) * t1;
          const z1 = a.y + (b.y - a.y) * t1;
          target.push(
            x0, getGroundYAt({ x: x0, y: z0 }) + liftY, z0,
            x1, getGroundYAt({ x: x1, y: z1 }) + liftY, z1,
          );
        }
      }
    };

    // Bajante vertical desde la base de la torre del tanque hasta el suelo
    const src = irrigation.resolvedSourcePos;
    const srcG = getGroundYAt(src);
    if (irrigation.config.tankElevationMeters > 0.1) {
      mPos.push(src.x, srcG + irrigation.config.tankElevationMeters, src.y, src.x, srcG + 0.08, src.y);
    }
    pushPoly(irrigation.feederLineLocal, 0.08, mPos);
    pushPoly(irrigation.headerLineLocal, 0.08, mPos);

    const lPos: number[] = [];
    for (const lat of irrigation.laterals) {
      pushPoly(lat.pointsLocal, 0.06, lPos);
    }

    let mg: THREE.BufferGeometry | null = null;
    if (mPos.length > 0) {
      mg = new THREE.BufferGeometry();
      mg.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
    }
    let lg: THREE.BufferGeometry | null = null;
    if (lPos.length > 0) {
      lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(lPos, 3));
    }
    return { mainGeo: mg, lateralGeo: lg };
  }, [getGroundYAt, irrigation, visible]);

  useEffect(() => () => emitterGeo.dispose(), [emitterGeo]);
  useEffect(() => () => emitterMat.dispose(), [emitterMat]);
  useEffect(() => () => mainGeo?.dispose(), [mainGeo]);
  useEffect(() => () => lateralGeo?.dispose(), [lateralGeo]);

  useEffect(() => {
    const mesh = emitterMeshRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    mesh.count = emitters.length;
    for (let i = 0; i < emitters.length; i++) {
      const em = emitters[i];
      const gy = getGroundYAt(em.pos);
      dummy.position.set(em.pos.x + 0.18, gy + 0.05, em.pos.y + 0.18);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [emitterCapacity, emitters, getGroundYAt]);

  if (!visible || !irrigation) return null;

  const src = irrigation.resolvedSourcePos;
  const srcGroundY = getGroundYAt(src);
  const towerH = Math.max(0, irrigation.config.tankElevationMeters);
  const tankRadius = irrigation.bom.recommendedTankLiters >= 5000 ? 0.95 : irrigation.bom.recommendedTankLiters >= 2000 ? 0.72 : 0.55;
  const tankHeight = irrigation.bom.recommendedTankLiters >= 5000 ? 1.85 : 1.4;
  const legSpread = tankRadius * 0.72;

  return (
    <group>
      {/* Tanque de agua 3D + torre metálica a altura configurada */}
      <group position={[src.x, srcGroundY, src.y]}>
        {towerH > 0.15 && (
          <>
            {(
              [
                [-legSpread, -legSpread],
                [legSpread, -legSpread],
                [legSpread, legSpread],
                [-legSpread, legSpread],
              ] as const
            ).map(([lx, lz], idx) => (
              <mesh key={`leg-${idx}`} position={[lx, towerH * 0.5, lz]}>
                <cylinderGeometry args={[0.045, 0.055, towerH, 6]} />
                <meshStandardMaterial color="#475569" metalness={0.55} roughness={0.45} />
              </mesh>
            ))}
            <mesh position={[0, towerH, 0]}>
              <boxGeometry args={[tankRadius * 1.9, 0.08, tankRadius * 1.9]} />
              <meshStandardMaterial color="#334155" metalness={0.4} roughness={0.6} />
            </mesh>
          </>
        )}
        <mesh position={[0, towerH + tankHeight * 0.5 + 0.04, 0]}>
          <cylinderGeometry args={[tankRadius, tankRadius, tankHeight, 18]} />
          <meshStandardMaterial color="#1d4ed8" roughness={0.35} metalness={0.12} />
        </mesh>
        <mesh position={[0, towerH + tankHeight + 0.08, 0]}>
          <cylinderGeometry args={[tankRadius * 0.35, tankRadius * 0.38, 0.12, 12]} />
          <meshStandardMaterial color="#0f172a" roughness={0.6} />
        </mesh>
      </group>

      {mainGeo && (
        <lineSegments geometry={mainGeo}>
          <lineBasicMaterial color="#1d4ed8" />
        </lineSegments>
      )}
      {lateralGeo && (
        <lineSegments geometry={lateralGeo}>
          <lineBasicMaterial color="#38bdf8" />
        </lineSegments>
      )}
      {emitters.length > 0 && (
        <instancedMesh
          key={`emitters-${emitterCapacity}`}
          ref={emitterMeshRef}
          args={[emitterGeo, emitterMat, emitterCapacity]}
          frustumCulled={false}
        />
      )}
    </group>
  );
}

function FirstPersonAisleController({
  aisleStart,
  aisleEnd,
  autoWalk,
  getGroundYAt,
}: {
  aisleStart: Point2D;
  aisleEnd: Point2D;
  autoWalk: boolean;
  getGroundYAt: (p: Point2D) => number;
}) {
  const { camera, gl } = useThree();
  const keysRef = useRef<Record<string, boolean>>({});
  const draggingRef = useRef(false);
  const lastPtrRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const yawRef = useRef(0);
  const pitchRef = useRef(0.06);
  const autoProgressRef = useRef(0);
  const autoDirRef = useRef(1);

  useEffect(() => {
    const dx = aisleEnd.x - aisleStart.x;
    const dz = aisleEnd.y - aisleStart.y;
    const startElev = getGroundYAt(aisleStart);
    camera.position.set(aisleStart.x, startElev + 1.62, aisleStart.y);
    yawRef.current = Math.atan2(-dx, -dz);
    pitchRef.current = 0.08;
    autoProgressRef.current = 0.05;
    autoDirRef.current = 1;
  }, [aisleEnd.x, aisleEnd.y, aisleStart, camera, getGroundYAt]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current[e.code] = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };

    const dom = gl.domElement;
    const onPointerDown = (e: PointerEvent) => {
      draggingRef.current = true;
      lastPtrRef.current = { x: e.clientX, y: e.clientY };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      const dx = e.clientX - lastPtrRef.current.x;
      const dy = e.clientY - lastPtrRef.current.y;
      lastPtrRef.current = { x: e.clientX, y: e.clientY };
      yawRef.current -= dx * 0.0045;
      pitchRef.current = Math.max(-0.65, Math.min(0.85, pitchRef.current - dy * 0.004));
    };
    const onPointerUp = () => {
      draggingRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [gl.domElement]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const euler = new THREE.Euler(pitchRef.current, yawRef.current, 0, 'YXZ');
    camera.quaternion.setFromEuler(euler);

    if (autoWalk) {
      const aisleLen = Math.max(
        2,
        Math.hypot(aisleEnd.x - aisleStart.x, aisleEnd.y - aisleStart.y),
      );
      autoProgressRef.current += (dt * 1.9 * autoDirRef.current) / aisleLen;
      if (autoProgressRef.current >= 0.94) {
        autoProgressRef.current = 0.94;
        autoDirRef.current = -1;
      } else if (autoProgressRef.current <= 0.06) {
        autoProgressRef.current = 0.06;
        autoDirRef.current = 1;
      }
      const t = autoProgressRef.current;
      const nx = aisleStart.x + (aisleEnd.x - aisleStart.x) * t;
      const nz = aisleStart.y + (aisleEnd.y - aisleStart.y) * t;
      camera.position.x = nx;
      camera.position.z = nz;
      camera.position.y = getGroundYAt({ x: nx, y: nz }) + 1.62 + Math.sin(t * 28) * 0.025;
      return;
    }

    const keys = keysRef.current;
    const speed = 3.2 * dt;
    const forward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(0, yawRef.current, 0));
    const right = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(0, yawRef.current, 0));

    if (keys.KeyW || keys.ArrowUp) camera.position.addScaledVector(forward, speed);
    if (keys.KeyS || keys.ArrowDown) camera.position.addScaledVector(forward, -speed);
    if (keys.KeyD || keys.ArrowRight) camera.position.addScaledVector(right, speed);
    if (keys.KeyA || keys.ArrowLeft) camera.position.addScaledVector(right, -speed);
    camera.position.y = getGroundYAt({ x: camera.position.x, y: camera.position.z }) + 1.62;
  });

  return null;
}

function OrbitCameraPresetSync({
  presetKey,
  centroid,
}: {
  presetKey: string;
  centroid: Point2D;
}) {
  const { camera } = useThree();

  useEffect(() => {
    const cx = centroid.x;
    const cz = centroid.y;
    if (presetKey.startsWith('iso')) {
      camera.position.set(cx - 17, 13, cz + 21);
    } else if (presetKey.startsWith('top')) {
      camera.position.set(cx, 28, cz + 0.01);
    } else if (presetKey.startsWith('low')) {
      camera.position.set(cx - 14, 3.2, cz + 14);
    }
    camera.lookAt(cx, 1.1, cz);
  }, [camera, centroid.x, centroid.y, presetKey]);

  return null;
}

export function TrellisScene3D({
  vertices,
  metrics,
  frame,
  plantingLayout,
  structure,
  slopeConfig,
  onSelectElevationSource,
  onChangeSlopeConfig,
  onChangeDemSmoothing,
  onFetchOpenTopoDem,
  onFetchUsgs3depDem,
  onUpdateFieldVertexElevation,
  onAddFieldInternalPoint,
  onUpdateFieldInternalPoint,
  onRemoveFieldInternalPoint,
  localImport,
  localImportProgress,
  onImportLocalFile,
  onChangeLocalCrs,
  onToggleLidarGroundOnly,
  onToggleLidarFilterOutliers,
  onClearLocalFile,
  onDownloadSampleXyz,
  onOpenApiKeys,
  demLoading = false,
  demError = null,
  demDownloadFallbackUrl = null,
  apiKeyVersion = 0,
  openTopoQuotaVersion = 0,
  obstacles,
  solarConfig,
  solarPos,
  satAlignment,
  activeSatelliteId,
  onChangeSatelliteId,
  selectedPostId,
  onSelectPost,
  isComputingWorker = false,
  lastComputeMs = 0,
  contourAnalysis,
  flowAnalysis,
  rowAlignment,
  waterLayers,
  onChangeWaterLayers,
  onAlignRowsToContour,
  irrigation,
  showIrrigationNetwork = false,
  onToggleIrrigationNetwork,
  unsafeSpanIds,
  unsafePostIds,
  growthMonth = 18,
  onChangeGrowthMonth,
  growthState,
  canopyAudit,
  onRegisterSnapshotCapture,
}: TrellisScene3DProps) {
  const { t } = useI18n();
  const [cameraMode, setCameraMode] = useState<CameraMode3D>('orbit');
  const [orbitPresetKey, setOrbitPresetKey] = useState('iso-0');
  const [showUnderground, setShowUnderground] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [showPerfHud, setShowPerfHud] = useState(true);
  const [isReliefPanelOpen, setIsReliefPanelOpen] = useState(false);
  const [perfStats, setPerfStats] = useState<PerfStats>({
    fps: 60,
    drawCalls: 0,
    triangles: 0,
    lines: 0,
    geometries: 0,
    textures: 0,
  });

  const [useSatelliteTexture, setUseSatelliteTexture] = useState(false);
  const [satStatus, setSatStatus] = useState<'idle' | 'loading' | 'ready' | 'fallback'>('idle');
  const [satData, setSatData] = useState<StitchedSatelliteTexture | null>(null);
  const [satTexture, setSatTexture] = useState<THREE.CanvasTexture | null>(null);
  const [autoWalk, setAutoWalk] = useState(false);
  const [aisleIdx, setAisleIdx] = useState(0);
  const [isGrowthPlaying, setIsGrowthPlaying] = useState(false);
  const [loopGrowthAnim, setLoopGrowthAnim] = useState(true);
  const growthMonthRef = useRef(growthMonth);
  growthMonthRef.current = growthMonth;

  // Animación fluida Mes 0 -> 24 en ~10 segundos (24 meses / 0.096 cada 40ms) sin disparar DEM/clima
  useEffect(() => {
    if (!isGrowthPlaying || !onChangeGrowthMonth) return;
    const timer = window.setInterval(() => {
      const next = growthMonthRef.current + 0.096;
      if (next >= 24) {
        if (loopGrowthAnim) {
          onChangeGrowthMonth(0);
        } else {
          onChangeGrowthMonth(24);
          setIsGrowthPlaying(false);
        }
      } else {
        onChangeGrowthMonth(Number(next.toFixed(2)));
      }
    }, 40);
    return () => window.clearInterval(timer);
  }, [isGrowthPlaying, loopGrowthAnim, onChangeGrowthMonth]);

  const lod = getLodTier(plantingLayout.stats.activeCount);
  const enableShadows = lod !== 'low';
  const shadowMapSize = lod === 'high' ? 2048 : 1024;

  const polygonPts = useMemo(() => vertices.map((v) => v.pos), [vertices]);
  const unsafeSpanSet = useMemo(() => new Set(unsafeSpanIds ?? []), [unsafeSpanIds]);
  const unsafePostSet = useMemo(() => new Set(unsafePostIds ?? []), [unsafePostIds]);
  const maxGroundY = useMemo(
    () => getMaxTerrainElevation(polygonPts, metrics.centroid, frame, slopeConfig),
    [frame, metrics.centroid, polygonPts, slopeConfig],
  );

  const getGroundYAt = useMemo(
    () => (pt: Point2D) => getTerrainElevation(pt, metrics.centroid, frame, slopeConfig),
    [frame, metrics.centroid, slopeConfig],
  );

  const getRoofYAt = useMemo(
    () => (pt: Point2D) =>
      getRoofElevation(
        pt,
        metrics.centroid,
        maxGroundY,
        frame,
        slopeConfig,
        structure.config.canopyHeightM,
      ),
    [frame, maxGroundY, metrics.centroid, slopeConfig, structure.config.canopyHeightM],
  );

  // Descargar tiles de Esri en un canvas offscreen para CanvasTexture (con .dispose() limpio)
  useEffect(() => {
    if (!useSatelliteTexture) {
      setSatStatus('idle');
      setSatData(null);
      setSatTexture((prev) => {
        prev?.dispose();
        return null;
      });
      return;
    }

    let cancelled = false;
    setSatStatus('loading');

    const half = 42;
    const patchLocalCorners: Point2D[] = [
      { x: metrics.centroid.x - half, y: metrics.centroid.y - half },
      { x: metrics.centroid.x + half, y: metrics.centroid.y - half },
      { x: metrics.centroid.x + half, y: metrics.centroid.y + half },
      { x: metrics.centroid.x - half, y: metrics.centroid.y + half },
    ];
    const patchGpsCorners = patchLocalCorners.map((pt) =>
      shiftGpsByMeters(localToGps(pt, frame), satAlignment, frame),
    );

    fetchSatelliteTextureCanvas(activeSatelliteId, patchGpsCorners)
      .then((res) => {
        if (cancelled) return;
        if (!res) {
          setSatStatus('fallback');
          setSatData(null);
          setSatTexture((prev) => {
            prev?.dispose();
            return null;
          });
          return;
        }
        const tex = new THREE.CanvasTexture(res.canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        tex.needsUpdate = true;

        setSatData(res);
        setSatTexture((prev) => {
          prev?.dispose();
          return tex;
        });
        setSatStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setSatStatus('fallback');
        setSatData(null);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeSatelliteId,
    apiKeyVersion,
    frame,
    metrics.centroid.x,
    metrics.centroid.y,
    satAlignment,
    useSatelliteTexture,
  ]);

  useEffect(() => () => satTexture?.dispose(), [satTexture]);

  // Etiquetas WebGL limitadas a esquinas, poste seleccionado y máx. 4 críticos (mantiene draw calls bajos)
  const labeledPosts = useMemo(() => {
    if (!showLabels) return [];
    const list: PostSpec[] = [];
    let criticalShown = 0;
    for (const post of structure.posts) {
      if (post.role === 'corner' || post.id === selectedPostId) {
        list.push(post);
      } else if (post.status === 'critical' && criticalShown < 4) {
        list.push(post);
        criticalShown++;
      }
    }
    return list;
  }, [selectedPostId, showLabels, structure.posts]);

  const sunDistance = 42;
  const sunLightPos: [number, number, number] = [
    metrics.centroid.x + solarPos.sunDir3D.x * sunDistance,
    Math.max(2.5, solarPos.sunDir3D.y * sunDistance),
    metrics.centroid.y + solarPos.sunDir3D.z * sunDistance,
  ];
  const isLowSun = solarPos.altitudeDeg < 22;
  const skyColor = isLowSun ? '#fde68a' : '#dbeafe';
  const sunLightColor = isLowSun ? '#fed7aa' : '#fffbeb';
  const sunIntensity = solarPos.isDaylight ? (isLowSun ? 1.05 : 1.55) : 0.35;

  const aisles = useMemo(() => {
    const rows = plantingLayout.rows;
    const list: { label: string; start: Point2D; end: Point2D }[] = [];
    for (let i = 0; i < Math.min(rows.length - 1, 20); i++) {
      const rA = rows[i];
      const rB = rows[i + 1];
      if (rA.points.length === 0 || rB.points.length === 0) continue;
      const startA = rA.points[0];
      const endA = rA.points[rA.points.length - 1];
      const startB = rB.points[0];
      const endB = rB.points[rB.points.length - 1];
      list.push({
        label: `Pasillo ${i + 1} (S${i + 1}–S${i + 2})`,
        start: { x: (startA.x + startB.x) * 0.5, y: (startA.y + startB.y) * 0.5 },
        end: { x: (endA.x + endB.x) * 0.5, y: (endA.y + endB.y) * 0.5 },
      });
    }
    if (list.length === 0) {
      list.push({
        label: 'Pasillo central',
        start: { x: metrics.bounds.minX + 2, y: metrics.centroid.y },
        end: { x: metrics.bounds.maxX - 2, y: metrics.centroid.y },
      });
    }
    return list;
  }, [metrics.bounds.maxX, metrics.bounds.minX, metrics.centroid.y, plantingLayout.rows]);

  const activeAisle = aisles[Math.min(aisleIdx, aisles.length - 1)] ?? aisles[0];

  return (
    <div className="relative h-full w-full overflow-hidden bg-sky-100">
      <Canvas
        shadows={enableShadows}
        dpr={[1, 2]}
        camera={{
          fov: 48,
          near: 0.1,
          far: 450,
          position: [metrics.centroid.x - 17, 13, metrics.centroid.y + 21],
        }}
        onPointerMissed={() => onSelectPost(null)}
      >
        <color attach="background" args={[skyColor]} />
        <fog attach="fog" args={[skyColor, 65, 220]} />

        <PerformanceProbe enabled={showPerfHud} onReport={setPerfStats} />
        <SnapshotCaptureBridge onRegister={onRegisterSnapshotCapture} />

        {/* Iluminación solar astronómica real para Sotará, Cauca (2.19° N) */}
        <ambientLight intensity={0.38} />
        <hemisphereLight args={[skyColor, '#6b5139', 0.55]} />
        <directionalLight
          position={sunLightPos}
          color={sunLightColor}
          intensity={sunIntensity}
          castShadow={enableShadows}
          shadow-mapSize-width={shadowMapSize}
          shadow-mapSize-height={shadowMapSize}
          shadow-bias={-0.0005}
          shadow-camera-left={-36}
          shadow-camera-right={36}
          shadow-camera-top={36}
          shadow-camera-bottom={-36}
          shadow-camera-near={1}
          shadow-camera-far={130}
        />

        {solarPos.isDaylight && (
          <mesh position={sunLightPos}>
            <sphereGeometry args={[1.4, 12, 12]} />
            <meshBasicMaterial color={isLowSun ? '#fb923c' : '#fde047'} />
          </mesh>
        )}

        {/* Terreno inclinado + textura satelital opcional */}
        <PlotTerrainMesh
          vertices={vertices}
          centroid={metrics.centroid}
          frame={frame}
          slopeConfig={slopeConfig}
          showUnderground={showUnderground}
          satTexture={satTexture}
          satData={satData}
          satAlignment={satAlignment}
          enableShadows={enableShadows}
        />

        {/* Capas hidrológicas 3D (Curvas de nivel, Escorrentía D8, Encharcamiento y Zanjas) */}
        <HydrologyLayer3D
          contourAnalysis={contourAnalysis}
          flowAnalysis={flowAnalysis}
          waterLayers={waterLayers}
          getGroundYAt={getGroundYAt}
        />

        {/* Red de Riego por Goteo 3D (Tanque en torre + matriz + laterales + goteros) */}
        <IrrigationLayer3D
          irrigation={irrigation}
          visible={showIrrigationNetwork}
          getGroundYAt={getGroundYAt}
        />

        {/* Obstáculos reales en 3D */}
        {obstacles.map((obs) => (
          <ObstacleMesh3D
            key={obs.id}
            obstacle={obs}
            groundY={getGroundYAt(obs.pos)}
            castShadow={enableShadows}
          />
        ))}

        {/* InstancedMesh #1: TODOS los postes */}
        <PostsInstancedMesh
          posts={structure.posts}
          selectedPostId={selectedPostId}
          unsafePostSet={unsafePostSet}
          lod={lod}
          onSelectPost={(id) => onSelectPost(selectedPostId === id ? null : id)}
        />

        {/* InstancedMesh #2: TODOS los anclajes/muertos de tensores */}
        <AnchorsInstancedMesh anchors={structure.anchors} getGroundYAt={getGroundYAt} lod={lod} />

        {/* InstancedMesh #3 y #4 (+ frutos en LOD alto): TODAS las plantas con escala fenológica Mes 0–24 */}
        <PlantsInstancedLayer
          plants={plantingLayout.plants}
          plantingConfig={plantingLayout.config}
          getGroundYAt={getGroundYAt}
          getRoofYAt={getRoofYAt}
          lod={lod}
          growthState={growthState}
        />

        {/* EXACTAMENTE 2 THREE.LineSegments: (1) Cal. 12 + Tensores, (2) Malla 60 cm */}
        <BatchedWiresLayer
          primaryWires={structure.primaryWires}
          anchors={structure.anchors}
          secondaryWires={structure.secondaryWires}
          unsafeSpanSet={unsafeSpanSet}
          getGroundYAt={getGroundYAt}
          getRoofYAt={getRoofYAt}
        />

        {/* Etiquetas WebGL selectivas */}
        {labeledPosts.map((post) => (
          <PostLabelSprite
            key={`lbl-${post.id}`}
            text={`${post.id} · ${post.loadKg.toFixed(0)}kg`}
            bgColor={
              post.status === 'critical'
                ? '#dc2626'
                : post.id === selectedPostId
                  ? '#d97706'
                  : 'rgba(15, 23, 42, 0.85)'
            }
            position={[post.pos.x, post.roofY + 0.44, post.pos.y]}
          />
        ))}

        {cameraMode === 'orbit' ? (
          <>
            <OrbitCameraPresetSync presetKey={orbitPresetKey} centroid={metrics.centroid} />
            <OrbitControls
              makeDefault
              target={[metrics.centroid.x, 1.1, metrics.centroid.y]}
              enableDamping
              dampingFactor={0.08}
              minDistance={3}
              maxDistance={180}
              maxPolarAngle={showUnderground ? Math.PI * 0.72 : Math.PI / 2 - 0.03}
            />
          </>
        ) : (
          <FirstPersonAisleController
            aisleStart={activeAisle.start}
            aisleEnd={activeAisle.end}
            autoWalk={autoWalk}
            getGroundYAt={getGroundYAt}
          />
        )}
      </Canvas>

      {/* HUD superior izquierdo: Cámara, Textura Satelital, Rendimiento y alertas */}
      <div className="absolute top-3 left-3 flex flex-col items-start gap-2">
        <div className="ui-floating flex flex-wrap items-center gap-1 rounded-lg p-1">
          <button
            type="button"
            onClick={() => {
              setCameraMode('orbit');
              setAutoWalk(false);
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition"
            style={
              cameraMode === 'orbit'
                ? {
                    borderColor: 'var(--accent-primary)',
                    backgroundColor: 'var(--accent-primary)',
                    color: '#FFFFFF',
                  }
                : {
                    borderColor: 'transparent',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Orbit size={14} strokeWidth={1.65} />
            <span>{t('orbit3d')}</span>
          </button>

          <button
            type="button"
            onClick={() => setCameraMode('walk')}
            className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition"
            style={
              cameraMode === 'walk'
                ? {
                    borderColor: 'var(--accent-primary)',
                    backgroundColor: 'var(--accent-primary)',
                    color: '#FFFFFF',
                  }
                : {
                    borderColor: 'transparent',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Footprints size={14} strokeWidth={1.65} />
            <span>{t('walkRows')}</span>
          </button>

          <div className="h-4 w-px bg-[var(--border-hairline)]" />

          <button
            type="button"
            onClick={() => setUseSatelliteTexture((v) => !v)}
            title="Proyectar tiles de Esri World Imagery sobre la malla 3D del terreno"
            className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition"
            style={
              useSatelliteTexture
                ? {
                    borderColor: 'var(--accent-water)',
                    backgroundColor: 'var(--accent-water-tint)',
                    color: 'var(--accent-water)',
                  }
                : {
                    borderColor: 'transparent',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Satellite size={14} strokeWidth={1.65} />
            <span>{satStatus === 'loading' ? t('loading') : t('satTexture')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowUnderground((v) => !v)}
            title="Ver profundidad de enterrado de postes"
            className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition"
            style={
              showUnderground
                ? {
                    borderColor: 'var(--accent-earth)',
                    backgroundColor: 'var(--accent-earth-tint)',
                    color: 'var(--accent-earth)',
                  }
                : {
                    borderColor: 'transparent',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Eye size={14} strokeWidth={1.65} />
            <span>{t('buried')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLabels((v) => !v)}
            className="h-7 rounded-md border px-2 text-[11px] font-medium transition"
            style={
              showLabels
                ? {
                    borderColor: 'var(--border-strong)',
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-primary)',
                  }
                : {
                    borderColor: 'transparent',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            {t('labels')}
          </button>

          <button
            type="button"
            onClick={() => setShowPerfHud((v) => !v)}
            title="Mostrar/ocultar telemetría de rendimiento (FPS, draw calls, LOD)"
            className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition"
            style={
              showPerfHud
                ? {
                    borderColor: 'var(--text-primary)',
                    backgroundColor: 'var(--text-primary)',
                    color: 'var(--bg-surface)',
                  }
                : {
                    borderColor: 'transparent',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Activity size={14} strokeWidth={1.65} />
            <span>{t('performance')}</span>
          </button>

          <span className="font-data inline-flex items-center gap-1 px-1.5 text-[11px] font-medium text-[var(--accent-earth)]">
            <Sun size={14} strokeWidth={1.65} />
            {formatSolarHour(solarConfig.hourOfDay)}
          </span>
        </div>

        {/* Badge opcional de Modo Rendimiento (FPS, Draw Calls, LOD, Worker ms) */}
        {showPerfHud && (
          <div className="pointer-events-none flex flex-wrap items-center gap-2 rounded-md border border-[#2C312D] bg-[#181B19]/95 px-2.5 py-1 font-data text-[10.5px] font-medium text-[#ECEEEB]">
            <span className={perfStats.fps >= 45 ? 'text-emerald-400' : 'text-amber-300'}>
              {perfStats.fps} FPS
            </span>
            <span className="text-slate-500">·</span>
            <span className="text-sky-300">{perfStats.drawCalls} draw calls</span>
            <span className="text-slate-500">·</span>
            <span className="text-amber-200">{LOD_LABELS[lod]}</span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-300">
              {isComputingWorker ? 'Worker...' : `Worker ${lastComputeMs.toFixed(1)}ms`}
            </span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-400">{perfStats.geometries} geom</span>
          </div>
        )}

        {/* Toggles compactos de Capas de Agua y Relieve + Red de Riego en 3D */}
        {waterLayers &&
          onChangeWaterLayers &&
          contourAnalysis &&
          rowAlignment &&
          onAlignRowsToContour && (
            <div className="ui-floating flex flex-wrap items-center gap-1 rounded-lg px-1.5 py-1">
              <WaterLayersToolbar
                compact
                layers={waterLayers}
                onChangeLayers={onChangeWaterLayers}
                contourAnalysis={contourAnalysis}
                rowAlignment={rowAlignment}
                onAlignRowsToContour={onAlignRowsToContour}
                atRiskPlantsCount={flowAnalysis?.atRiskPlantIds.length ?? 0}
              />
              {onToggleIrrigationNetwork && (
                <button
                  type="button"
                  onClick={onToggleIrrigationNetwork}
                  title="Mostrar/ocultar Red de Riego por Goteo y Tanque 3D"
                  className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition"
                  style={
                    showIrrigationNetwork
                      ? {
                          borderColor: 'var(--accent-water)',
                          backgroundColor: 'var(--accent-water-tint)',
                          color: 'var(--accent-water)',
                        }
                      : {
                          borderColor: 'var(--border-hairline)',
                          backgroundColor: 'var(--bg-surface)',
                          color: 'var(--text-secondary)',
                        }
                  }
                >
                  <Droplets size={13} strokeWidth={1.65} />
                  <span>Riego</span>
                </button>
              )}
            </div>
          )}

        {/* Selector de fuente satelital 3D (Esri HD | MapTiler HD | Sentinel-2 2025) */}
        {useSatelliteTexture && (
          <div className="ui-floating flex flex-wrap items-center gap-1 rounded-lg p-1 text-[11px] font-medium">
            <span className="px-1.5 text-[10px] font-semibold text-slate-500">Fuente 3D:</span>
            {SATELLITE_IMAGERY_IDS.map((id) => {
              const def = IMAGERY_LAYERS[id];
              const active = activeSatelliteId === id;
              const missingKey =
                id === 'maptiler-sat' &&
                (() => {
                  void apiKeyVersion;
                  return !isImageryLayerAvailable('maptiler-sat');
                })();
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    if (missingKey) {
                      onOpenApiKeys();
                      return;
                    }
                    onChangeSatelliteId(id);
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 transition ${
                    active
                      ? 'bg-sky-700 text-white shadow-2xs'
                      : missingKey
                        ? 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                        : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span>{def.shortLabel}</span>
                  {missingKey && (
                    <span className="rounded bg-amber-200 px-1 text-[8.5px] font-extrabold text-amber-950">
                      Key $0
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {satStatus === 'fallback' && useSatelliteTexture && (
          <div className="rounded-xl border border-amber-300 bg-amber-50/95 px-3 py-1.5 text-[11px] font-semibold text-amber-950 shadow-xs">
            Sin acceso a tiles satelitales (red/CORS o API key) — usando color tierra de respaldo.
          </div>
        )}

        {satStatus === 'ready' && useSatelliteTexture && satData && (
          <div className="pointer-events-none max-w-[90vw] rounded-lg bg-slate-900/80 px-2.5 py-1 text-[10px] font-medium text-white">
            Textura 3D ({IMAGERY_LAYERS[satData.sourceId].shortLabel}
            {satData.usedFallbackYear ? ' · 2024' : ''}): {satData.attribution}
          </div>
        )}

        {structure.stats.hasCriticalAlerts && (
          <div
            className="ui-floating flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium"
            style={{
              borderColor: 'var(--accent-danger)',
              color: 'var(--accent-danger)',
            }}
          >
            <AlertTriangle size={14} strokeWidth={1.65} className="shrink-0" />
            <span>
              Tramos/postes críticos ({structure.stats.criticalSpanCount} vanos ·{' '}
              {structure.stats.criticalPostCount} postes)
            </span>
          </div>
        )}
      </div>

      {/* Controles inferiores de cámara 3D + Panel flotante interactivo de Relieve 3D */}
      <div className="pointer-events-none absolute right-3 bottom-3 left-3 flex flex-wrap items-end justify-between gap-2">
        <div className="pointer-events-auto relative flex flex-col items-start gap-2">
          {cameraMode === 'orbit' && isReliefPanelOpen && (() => {
            const activeSource = resolveElevationSourceId(slopeConfig);
            const isSat = isSatelliteElevationSource(activeSource);
            const isFieldMode = activeSource === 'manual' && slopeConfig.manualSubMode === 'field';
            const dem = slopeConfig.demGrid ?? null;
            const smallPlot = isSmallPlotForDem(metrics.bounds, metrics.areaM2);
            const centroidGps = localToGps(metrics.centroid, frame);
            const inUs = isInUnitedStates(centroidGps.lat, centroidGps.lng);

            const maptilerStatus = (() => {
              void apiKeyVersion;
              return getApiKeyStatus('maptiler');
            })();
            const openTopoStatus = (() => {
              void apiKeyVersion;
              return getApiKeyStatus('opentopography');
            })();
            const openTopoQuota = (() => {
              void openTopoQuotaVersion;
              return getOpenTopoQuotaStatus();
            })();
            const openTopoDataset: OpenTopoDatasetType =
              slopeConfig.openTopoDataset === 'USGS10m' && inUs ? 'USGS10m' : 'COP30';

            // Diagnóstico técnico en vivo (escala real 1:1)
            const fieldStats = slopeConfig.fieldStats;
            const manualVertexElevs =
              activeSource === 'manual' && !isFieldMode
                ? vertices.map((v) => getTerrainElevation(v.pos, metrics.centroid, frame, slopeConfig))
                : [0];
            const manualMin = Math.min(...manualVertexElevs);
            const manualMax = Math.max(...manualVertexElevs);
            const manualDelta = Math.max(0, manualMax - manualMin);
            const manualSlopePct =
              activeSource === 'manual' && !isFieldMode
                ? Number((Math.tan((slopeConfig.slopeDeg * Math.PI) / 180) * 100).toFixed(1))
                : 0;

            const diagMinMax =
              isSat && dem
                ? `${dem.minMsnm.toFixed(1)} / ${dem.maxMsnm.toFixed(1)} m`
                : isFieldMode && fieldStats
                  ? `${fieldStats.minRelM.toFixed(2)} / ${fieldStats.maxRelM.toFixed(2)} m (rel.)`
                  : activeSource === 'manual'
                    ? `${manualMin.toFixed(2)} / ${manualMax.toFixed(2)} m (rel.)`
                    : '0.0 / 0.0 m (rel.)';
            const diagDelta =
              isSat && dem
                ? `${dem.reliefM.toFixed(2)} m`
                : isFieldMode && fieldStats
                  ? `${fieldStats.deltaM.toFixed(2)} m`
                  : activeSource === 'manual'
                    ? `${manualDelta.toFixed(2)} m`
                    : '0.00 m';
            const diagSlopePct =
              isSat && dem
                ? `${dem.estimatedSlopePct.toFixed(1)}% (${dem.estimatedSlopeDeg.toFixed(1)}°)`
                : isFieldMode && fieldStats
                  ? `${fieldStats.avgSlopePct.toFixed(1)}% (${fieldStats.avgSlopeDeg.toFixed(1)}°)`
                  : activeSource === 'manual'
                    ? `${manualSlopePct.toFixed(1)}% (${slopeConfig.slopeDeg}°)`
                    : '0.0% (0°)';
            const diagSource =
              isSat && dem
                ? `${dem.sourceName ?? 'DEM Satelital'} · ${dem.resolutionLabel ?? '~30 m'}`
                : isFieldMode
                  ? `Calibración de Campo IDW (p=2 · ${fieldStats?.controlPointCount ?? vertices.length} pts)`
                  : activeSource === 'manual'
                    ? `Pendiente Manual · ${slopeConfig.roofMode === 'level' ? 'Techo nivelado' : 'Paralelo'}`
                    : 'Terreno Plano 0% · 0% (Plano)';
            const diagAttribution =
              isSat && dem
                ? dem.attribution ?? 'Datos de elevación satelital'
                : isFieldMode
                  ? 'Cotas relativas medidas en campo (interpolación IDW 1:1)'
                  : activeSource === 'manual'
                    ? 'Plano paramétrico local (escala vertical 1:1)'
                    : 'Modelo plano local (0%)';

            const vertexElevMap = slopeConfig.fieldCalibration?.vertexElevationsM ?? {};
            const internalPts = slopeConfig.fieldCalibration?.internalPoints ?? [];

            return (
              <div className="ui-modal max-h-[74vh] w-[345px] max-w-[92vw] overflow-y-auto select-none rounded-lg p-3.5 text-xs sm:w-[385px]">
                {/* Encabezado */}
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Mountain className="h-4 w-4 text-emerald-700" />
                    <span className="text-xs font-extrabold tracking-tight text-slate-900">
                      Motor de Relieve 3D (1:1)
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={onOpenApiKeys}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10.5px] font-bold text-slate-700 transition hover:bg-amber-50 hover:text-amber-900"
                    >
                      <KeyRound className="h-3 w-3 text-amber-600" />
                      <span>API Keys ($0)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsReliefPanelOpen(false)}
                      aria-label="Cerrar panel de relieve"
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Fuentes rápidas automáticas */}
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-[11px] font-bold">
                  {(
                    [
                      { id: 'flat', label: 'Plano 0%' },
                      { id: 'aws-terrarium', label: 'AWS 30m' },
                      { id: 'maptiler-rgb', label: 'MapTiler RGB' },
                      { id: 'manual', label: 'Manual / Campo' },
                    ] as const
                  ).map((opt) => {
                    const isActive =
                      activeSource === opt.id ||
                      (opt.id === 'aws-terrarium' && activeSource === 'open-meteo');
                    const needsKey = opt.id === 'maptiler-rgb' && maptilerStatus === 'missing';
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={demLoading}
                        onClick={() => onSelectElevationSource(opt.id)}
                        className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 transition ${
                          isActive
                            ? opt.id === 'flat' || opt.id === 'manual'
                              ? 'bg-emerald-700 text-white shadow-2xs'
                              : 'bg-sky-700 text-white shadow-2xs'
                            : 'text-slate-700 hover:bg-white/80'
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                        {needsKey && (
                          <span
                            title="Requiere API key gratuita ($0) — usará respaldo si no se configura"
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              isActive ? 'bg-amber-300' : 'bg-amber-500'
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Sección compacta: Alta precisión bajo demanda (OpenTopography + USGS 3DEP 1m) */}
                <div className="mt-2 space-y-1.5 rounded-xl border border-indigo-200/80 bg-indigo-50/45 p-2">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold tracking-wide text-indigo-950 uppercase">
                    <span>Alta precisión bajo demanda</span>
                    <span
                      className={`font-mono-tabular rounded-full px-1.5 py-0.2 text-[9.5px] ${
                        openTopoQuota.isNearLimit
                          ? 'bg-amber-200 text-amber-950'
                          : 'bg-white text-indigo-900 ring-1 ring-indigo-200'
                      }`}
                    >
                      Cuota hoy: {openTopoQuota.used} / {openTopoQuota.limit}
                    </span>
                  </div>

                  {/* OpenTopography DEM (COP30 / USGS10m) — NUNCA automático */}
                  <div className="flex flex-wrap items-center gap-1">
                    <select
                      aria-label="Dataset OpenTopography DEM"
                      value={openTopoDataset}
                      onChange={(e) =>
                        onChangeSlopeConfig({
                          openTopoDataset: e.target.value as OpenTopoDatasetType,
                        })
                      }
                      className="rounded-md border border-indigo-200 bg-white px-1.5 py-1 text-[10.5px] font-bold text-slate-800"
                    >
                      <option value="COP30">COP30 (30m Global)</option>
                      <option value="USGS10m" disabled={!inUs}>
                        USGS10m {inUs ? '(10m EE. UU.)' : '(Solo EE. UU.)'}
                      </option>
                    </select>

                    <button
                      type="button"
                      disabled={demLoading || openTopoQuota.isBlocked}
                      onClick={() => {
                        if (openTopoStatus === 'missing') {
                          onOpenApiKeys();
                          return;
                        }
                        onFetchOpenTopoDem(openTopoDataset);
                      }}
                      className={`flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-bold transition disabled:opacity-50 ${
                        activeSource === 'opentopo-dem'
                          ? 'bg-indigo-700 text-white'
                          : 'bg-white text-indigo-950 ring-1 ring-indigo-300 hover:bg-indigo-100'
                      }`}
                    >
                      <Download className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {openTopoStatus === 'missing'
                          ? 'OpenTopo (API Key $0)'
                          : 'Consultar DEM oficial (OpenTopography)'}
                      </span>
                    </button>
                  </div>

                  {/* USGS 3DEP 1m (solo habilitado en EE. UU., $0 sin API key) */}
                  <button
                    type="button"
                    disabled={demLoading || !inUs}
                    onClick={onFetchUsgs3depDem}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1 text-[10.5px] font-bold transition ${
                      !inUs
                        ? 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400'
                        : activeSource === 'usgs-3dep'
                          ? 'bg-indigo-700 text-white'
                          : 'border border-indigo-200 bg-white text-indigo-950 hover:bg-indigo-100'
                    }`}
                  >
                    <span>USGS 3DEP 1m (LiDAR · Gratis)</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[9px] ${
                        inUs
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-slate-200 text-slate-500'
                      }`}
                    >
                      {inUs ? 'EE. UU.' : 'Solo EE. UU.'}
                    </span>
                  </button>
                </div>

                {/* Sección Bloque 4: Importador Local 100% navegador (.tif · .las · .xyz · .csv) */}
                <LocalElevationImportSection
                  localImport={localImport}
                  progress={localImportProgress}
                  isBusy={demLoading || localImportProgress !== null}
                  onImportFile={onImportLocalFile}
                  onChangeCrs={onChangeLocalCrs}
                  onToggleLidarGroundOnly={onToggleLidarGroundOnly}
                  onToggleLidarFilterOutliers={onToggleLidarFilterOutliers}
                  onClearLocalFile={onClearLocalFile}
                  onDownloadSampleXyz={onDownloadSampleXyz}
                />

                {/* Controles Manual / Calibración de Campo (2 sub-modos claros) */}
                {activeSource === 'manual' && (
                  <div className="mt-2.5 space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-0.5 text-[10.5px] font-bold">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSlopeConfig({
                            sourceId: 'manual',
                            mode: 'manual',
                            manualSubMode: 'global',
                          })
                        }
                        className={`rounded-md py-1 transition ${
                          !isFieldMode
                            ? 'bg-white text-emerald-900 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pendiente global
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSlopeConfig({
                            sourceId: 'manual',
                            mode: 'manual',
                            manualSubMode: 'field',
                          })
                        }
                        className={`rounded-md py-1 transition ${
                          isFieldMode
                            ? 'bg-emerald-700 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Calibración de campo
                      </button>
                    </div>

                    {!isFieldMode ? (
                      <>
                        <div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-slate-700">Inclinación</span>
                            <span className="font-mono-tabular font-bold text-emerald-900">
                              {slopeConfig.slopeDeg}° ({manualSlopePct.toFixed(0)}%)
                            </span>
                          </div>
                          <input
                            type="range"
                            aria-label="Inclinación manual 3D"
                            min={0}
                            max={35}
                            step={1}
                            value={slopeConfig.slopeDeg}
                            onChange={(e) =>
                              onChangeSlopeConfig({
                                sourceId: 'manual',
                                mode: 'manual',
                                manualSubMode: 'global',
                                slopeDeg: Number(e.target.value),
                              })
                            }
                            className="mt-1 h-1.5 w-full cursor-pointer accent-emerald-700"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-slate-700">Dirección caída agua</span>
                            <span className="font-mono-tabular font-bold text-sky-800">
                              {slopeConfig.fallAzimuthDeg}°{' '}
                              {formatCardinalFromAzimuth(slopeConfig.fallAzimuthDeg)}
                            </span>
                          </div>
                          <input
                            type="range"
                            aria-label="Dirección caída agua 3D"
                            min={0}
                            max={360}
                            step={5}
                            value={slopeConfig.fallAzimuthDeg}
                            onChange={(e) =>
                              onChangeSlopeConfig({
                                sourceId: 'manual',
                                mode: 'manual',
                                manualSubMode: 'global',
                                fallAzimuthDeg: Number(e.target.value),
                              })
                            }
                            className="mt-1 h-1.5 w-full cursor-pointer accent-sky-600"
                          />
                        </div>
                      </>
                    ) : (
                      /* Sub-modo: Calibración de Campo (Vértices / Nivel IDW p=2) */
                      <div className="space-y-2">
                        <p className="text-[10px] leading-snug text-slate-600">
                          Ingresa cotas relativas medidas con manguera de niveles / nivel óptico (P1
                          = 0.00 m referencia). Interpolación IDW (p=2).
                        </p>

                        <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
                          {vertices.map((v, idx) => {
                            const isRef = idx === 0;
                            const val = isRef ? 0 : (vertexElevMap[v.id] ?? 0);
                            return (
                              <div
                                key={`fc-v-${v.id}`}
                                className="flex items-center justify-between gap-2 rounded-md bg-white px-2 py-1 ring-1 ring-slate-200/80"
                              >
                                <span className="font-mono-tabular text-[10.5px] font-bold text-slate-800">
                                  {v.id}{' '}
                                  <span className="font-normal text-slate-400">
                                    {isRef ? '(Ref.)' : v.shortLabel}
                                  </span>
                                </span>
                                {isRef ? (
                                  <span className="font-mono-tabular rounded bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-900">
                                    0.00 m
                                  </span>
                                ) : (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      step="0.05"
                                      min="-20"
                                      max="20"
                                      aria-label={`Altura relativa vértice ${v.id} en metros`}
                                      value={val}
                                      onChange={(e) => {
                                        const num = Number(e.target.value);
                                        if (Number.isFinite(num)) {
                                          onUpdateFieldVertexElevation(v.id, num);
                                        }
                                      }}
                                      className="font-mono-tabular w-18 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right text-[11px] font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
                                    />
                                    <span className="text-[10px] text-slate-400">m</span>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Puntos de nivel internos opcionales */}
                        <div className="border-t border-slate-200/80 pt-1.5">
                          <div className="mb-1 flex items-center justify-between">
                            <span className="text-[10px] font-bold text-slate-600">
                              Puntos internos ({internalPts.length})
                            </span>
                            <button
                              type="button"
                              onClick={onAddFieldInternalPoint}
                              className="inline-flex items-center gap-1 rounded bg-emerald-700 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-800"
                            >
                              <Plus className="h-2.5 w-2.5" />
                              <span>Agregar punto interno</span>
                            </button>
                          </div>

                          {internalPts.length > 0 && (
                            <div className="max-h-24 space-y-1 overflow-y-auto pr-0.5">
                              {internalPts.map((ip) => (
                                <div
                                  key={ip.id}
                                  className="flex items-center gap-1 rounded-md bg-white px-1.5 py-1 text-[10px] ring-1 ring-slate-200/80"
                                >
                                  <span className="font-mono-tabular font-bold text-teal-800">
                                    {ip.id}
                                  </span>
                                  <input
                                    type="number"
                                    step="0.5"
                                    aria-label={`X punto ${ip.id}`}
                                    value={Number(ip.pos.x.toFixed(1))}
                                    onChange={(e) => {
                                      const x = Number(e.target.value);
                                      if (Number.isFinite(x)) {
                                        onUpdateFieldInternalPoint(ip.id, {
                                          pos: { x, y: ip.pos.y },
                                        });
                                      }
                                    }}
                                    className="font-mono-tabular w-11 rounded border border-slate-200 px-1 py-0.5 text-right"
                                    title="Avance X (m)"
                                  />
                                  <input
                                    type="number"
                                    step="0.5"
                                    aria-label={`Y punto ${ip.id}`}
                                    value={Number(ip.pos.y.toFixed(1))}
                                    onChange={(e) => {
                                      const y = Number(e.target.value);
                                      if (Number.isFinite(y)) {
                                        onUpdateFieldInternalPoint(ip.id, {
                                          pos: { x: ip.pos.x, y },
                                        });
                                      }
                                    }}
                                    className="font-mono-tabular w-11 rounded border border-slate-200 px-1 py-0.5 text-right"
                                    title="Entrada Y (m)"
                                  />
                                  <input
                                    type="number"
                                    step="0.05"
                                    aria-label={`Cota Z punto ${ip.id}`}
                                    value={ip.elevationM}
                                    onChange={(e) => {
                                      const z = Number(e.target.value);
                                      if (Number.isFinite(z)) {
                                        onUpdateFieldInternalPoint(ip.id, { elevationM: z });
                                      }
                                    }}
                                    className="font-mono-tabular w-14 rounded border border-emerald-300 bg-emerald-50/40 px-1 py-0.5 text-right font-bold text-emerald-950"
                                    title="Altura relativa Z (m)"
                                  />
                                  <span className="text-slate-400">m</span>
                                  <button
                                    type="button"
                                    onClick={() => onRemoveFieldInternalPoint(ip.id)}
                                    aria-label={`Eliminar punto ${ip.id}`}
                                    className="ml-auto rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1 pt-0.5 text-[10.5px] font-bold">
                      <button
                        type="button"
                        onClick={() => onChangeSlopeConfig({ roofMode: 'parallel' })}
                        className={`rounded-md border py-1 ${
                          slopeConfig.roofMode === 'parallel'
                            ? 'border-emerald-600 bg-emerald-700 text-white'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        Techo paralelo
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeSlopeConfig({ roofMode: 'level' })}
                        className={`rounded-md border py-1 ${
                          slopeConfig.roofMode === 'level'
                            ? 'border-emerald-600 bg-emerald-700 text-white'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        Techo nivelado
                      </button>
                    </div>
                  </div>
                )}

                {/* Controles DEM Satelital: Suavizado DEM + avisos */}
                {isSat && (
                  <div className="mt-2.5 space-y-2 rounded-xl border border-sky-200 bg-sky-50/50 p-2.5">
                    <div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-sky-950">Suavizado DEM</span>
                        <span className="font-mono-tabular font-bold text-sky-900">
                          {Math.round(slopeConfig.demSmoothing ?? 0)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Suavizado DEM"
                        min={0}
                        max={100}
                        step={5}
                        value={slopeConfig.demSmoothing ?? 0}
                        onChange={(e) => onChangeDemSmoothing(Number(e.target.value))}
                        className="mt-1 h-1.5 w-full cursor-pointer accent-sky-700"
                      />
                    </div>

                    {smallPlot &&
                      activeSource !== 'usgs-3dep' &&
                      activeSource !== 'local-geotiff' &&
                      activeSource !== 'local-lidar' && (
                        <div className="flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-[10.5px] leading-snug text-amber-950">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span>{SMALL_PLOT_DEM_WARNING}</span>
                        </div>
                      )}

                    {dem?.warning &&
                      (dem.fallbackUsed ||
                        activeSource === 'local-geotiff' ||
                        activeSource === 'local-lidar') && (
                        <div className="rounded-lg border border-sky-300 bg-white px-2 py-1.5 text-[10.5px] leading-snug text-sky-950">
                          {dem.warning.replace(SMALL_PLOT_DEM_WARNING, '').trim()}
                        </div>
                      )}
                  </div>
                )}

                {demError && (
                  <div className="mt-2 space-y-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[10.5px] font-semibold text-red-800">
                    <p>{demError}</p>
                    {demDownloadFallbackUrl && (
                      <a
                        href={demDownloadFallbackUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-1 text-[10px] font-bold text-white hover:bg-slate-800"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Descargar .tif en nueva pestaña</span>
                      </a>
                    )}
                  </div>
                )}

                {/* Caja de diagnóstico técnico en vivo */}
                <div className="mt-2.5 rounded-xl border border-slate-200 bg-slate-50/90 p-2.5">
                  <div className="grid grid-cols-3 gap-1.5 text-center font-mono-tabular">
                    <div className="rounded-lg bg-white p-1.5 ring-1 ring-slate-200/80">
                      <p className="text-[9px] font-semibold text-slate-500">Min / Max (msnm)</p>
                      <p className="mt-0.5 text-[10.5px] font-extrabold text-slate-900">
                        {diagMinMax}
                      </p>
                    </div>
                    <div className="rounded-lg bg-white p-1.5 ring-1 ring-slate-200/80">
                      <p className="text-[9px] font-semibold text-slate-500">Desnivel Δ</p>
                      <p className="mt-0.5 text-[10.5px] font-extrabold text-emerald-900">
                        {diagDelta}
                      </p>
                    </div>
                    <div className="rounded-lg bg-white p-1.5 ring-1 ring-slate-200/80">
                      <p className="text-[9px] font-semibold text-slate-500">Pendiente media</p>
                      <p className="mt-0.5 text-[10.5px] font-extrabold text-sky-900">
                        {diagSlopePct}
                      </p>
                    </div>
                  </div>
                  <p className="mt-2 text-[10px] font-semibold text-slate-700">
                    Fuente: <span className="font-normal text-slate-600">{diagSource}</span>
                  </p>
                  <p className="mt-0.5 text-[9.5px] leading-tight text-slate-500">
                    {diagAttribution}
                  </p>
                </div>
              </div>
            );
          })()}

          <div className="ui-floating flex flex-wrap items-center gap-2 rounded-lg px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
            {cameraMode === 'orbit' ? (
              (() => {
                const activeSource = resolveElevationSourceId(slopeConfig);
                const isSat = isSatelliteElevationSource(activeSource);
                const isField = isFieldCalibrationActive(slopeConfig);
                const eff = getEffectiveSlopeStats(slopeConfig);
                const label = demLoading
                  ? 'Cargando relieve DEM...'
                  : activeSource === 'flat'
                    ? 'Relieve: Plano 0%'
                    : isField && slopeConfig.fieldStats
                      ? `Relieve Campo IDW (Δ ${slopeConfig.fieldStats.deltaM.toFixed(2)} m · ${slopeConfig.fieldStats.avgSlopePct.toFixed(1)}%)`
                      : isSat && slopeConfig.demGrid
                        ? `Relieve DEM (${
                            slopeConfig.demGrid.sourceId === 'maptiler-rgb'
                              ? 'MapTiler'
                              : slopeConfig.demGrid.sourceId === 'opentopo-dem'
                                ? 'OpenTopo'
                                : slopeConfig.demGrid.sourceId === 'usgs-3dep'
                                  ? 'USGS 3DEP 1m'
                                  : slopeConfig.demGrid.sourceId === 'local-geotiff'
                                    ? 'GeoTIFF Local'
                                    : slopeConfig.demGrid.sourceId === 'local-lidar'
                                      ? 'LiDAR Local'
                                      : slopeConfig.demGrid.sourceId === 'open-meteo'
                                        ? 'Respaldo 90m'
                                        : 'AWS 30m'
                          } · ${Math.round(slopeConfig.demGrid.refElevationMsnm)} msnm · ${slopeConfig.demGrid.estimatedSlopePct.toFixed(1)}%)`
                        : `Relieve Manual ${eff.slopeDeg}° (${slopeConfig.roofMode === 'level' ? 'nivelado' : 'paralelo'})`;

                return (
                  <button
                    type="button"
                    onClick={() => setIsReliefPanelOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 font-semibold text-slate-800 transition hover:text-emerald-800"
                    title="Abrir controles del motor de relieve 3D y diagnóstico técnico"
                  >
                    {demLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-700" />
                    ) : (
                      <Mountain className="h-3.5 w-3.5 text-emerald-700" />
                    )}
                    <span>
                      {label} · Sol {solarPos.altitudeDeg.toFixed(0)}°
                    </span>
                    {isReliefPanelOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                    ) : (
                      <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                    )}
                  </button>
                );
              })()
            ) : (
              <>
                <span className="font-semibold text-emerald-900">1ª Persona:</span>
                <span>WASD / Flechas · Arrastra para mirar</span>
                <div className="h-3.5 w-px bg-slate-200" />
                <select
                  aria-label="Seleccionar pasillo de surcos"
                  value={Math.min(aisleIdx, aisles.length - 1)}
                  onChange={(e) => setAisleIdx(Number(e.target.value))}
                  className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-800"
                >
                  {aisles.map((a, idx) => (
                    <option key={a.label} value={idx}>
                      {a.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setAutoWalk((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                    autoWalk
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {autoWalk ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  <span>{autoWalk ? 'Pausar' : 'Auto'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Controles derechos: Línea de Tiempo de Crecimiento 3D (Mes 0–24) + Vistas rápidas */}
        <div className="pointer-events-auto flex flex-col items-end gap-1.5">
          {onChangeGrowthMonth && growthState && (
            <div className="ui-floating flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  if (!isGrowthPlaying && growthMonth >= 23.8) {
                    onChangeGrowthMonth(0);
                  }
                  setIsGrowthPlaying((v) => !v);
                }}
                title={isGrowthPlaying ? 'Pausar simulación de crecimiento' : 'Animar crecimiento de Mes 0 a Mes 24 (~10 s)'}
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition"
                style={
                  isGrowthPlaying
                    ? {
                        borderColor: 'var(--accent-primary)',
                        backgroundColor: 'var(--accent-primary)',
                        color: '#FFFFFF',
                      }
                    : {
                        borderColor: 'var(--border-hairline)',
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-primary)',
                      }
                }
              >
                {isGrowthPlaying ? <Pause size={12} strokeWidth={1.65} /> : <Play size={12} strokeWidth={1.65} />}
                <span>{isGrowthPlaying ? 'Pausa' : 'Crecer'}</span>
              </button>

              <button
                type="button"
                onClick={() => setLoopGrowthAnim((v) => !v)}
                title={loopGrowthAnim ? 'Bucle activado' : 'Bucle desactivado'}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border transition"
                style={
                  loopGrowthAnim
                    ? {
                        borderColor: 'var(--text-primary)',
                        backgroundColor: 'var(--text-primary)',
                        color: 'var(--bg-surface)',
                      }
                    : {
                        borderColor: 'var(--border-hairline)',
                        backgroundColor: 'var(--bg-surface)',
                        color: 'var(--text-secondary)',
                      }
                }
              >
                <Repeat size={12} strokeWidth={1.65} />
              </button>

              <div className="flex items-center gap-1.5">
                <Sprout size={14} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                <span className="font-data font-semibold text-[var(--text-primary)]">
                  Mes {Math.round(growthMonth)}/24
                </span>
              </div>

              <input
                type="range"
                aria-label="Línea de tiempo de crecimiento del cultivo en meses"
                min={0}
                max={24}
                step={0.25}
                value={growthMonth}
                onChange={(e) => {
                  setIsGrowthPlaying(false);
                  onChangeGrowthMonth(Number(e.target.value));
                }}
                className="w-24 sm:w-28"
              />

              <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-primary)]">
                {growthState.stageName}
              </span>

              {canopyAudit && (
                <span
                  title={canopyAudit.statusMessage}
                  className={`font-mono-tabular rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                    canopyAudit.needsThinningPruning
                      ? 'bg-amber-100 text-amber-950 ring-1 ring-amber-300'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Copa {canopyAudit.coveragePercent.toFixed(0)}%
                  {canopyAudit.needsThinningPruning ? ` · Podar (${canopyAudit.overlappingPairsCount})` : ''}
                </span>
              )}
            </div>
          )}

          {cameraMode === 'orbit' && (
            <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white/94 p-1 text-[11px] font-semibold text-slate-700 shadow-xs">
              <button
                type="button"
                onClick={() => setOrbitPresetKey(`iso-${Date.now()}`)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-100"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Isométrica</span>
              </button>
              <button
                type="button"
                onClick={() => setOrbitPresetKey(`low-${Date.now()}`)}
                className="rounded-lg px-2 py-1 hover:bg-slate-100"
              >
                Bajo techo
              </button>
              <button
                type="button"
                onClick={() => setOrbitPresetKey(`top-${Date.now()}`)}
                className="rounded-lg px-2 py-1 hover:bg-slate-100"
              >
                Superior
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
