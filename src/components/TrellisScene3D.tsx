import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  AlertTriangle,
  Compass,
  Eye,
  Footprints,
  Orbit,
  Pause,
  Play,
  RotateCcw,
  Satellite,
  Sun,
} from 'lucide-react';
import {
  computeVertexUvOnTileGrid,
  fetchEsriSatelliteCanvas,
  formatSolarHour,
  getMaxTerrainElevation,
  getRoofElevation,
  getTerrainElevation,
  localToGps,
  shiftGpsByMeters,
  type LocalFrame,
  type PlotVertex,
  type Point2D,
  type PolygonMetrics,
  type SatelliteAlignmentOffset,
  type SolarConfig,
  type SolarPositionResult,
  type StitchedSatelliteTexture,
  type TerrainObstacle,
  type TerrainSlopeConfig,
} from '../geo';
import type { PlantNode, PlantingLayoutResult } from '../layout';
import type {
  GuyWireAnchor,
  PostSpec,
  TrellisStructureSummary,
  WireSpan,
} from '../structure';

export type CameraMode3D = 'orbit' | 'walk';

interface TrellisScene3DProps {
  vertices: PlotVertex[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  slopeConfig: TerrainSlopeConfig;
  obstacles: TerrainObstacle[];
  solarConfig: SolarConfig;
  solarPos: SolarPositionResult;
  satAlignment: SatelliteAlignmentOffset;
  selectedPostId: string | null;
  onSelectPost: (postId: string | null) => void;
}

function CylinderSegment({
  start,
  end,
  radius,
  color,
  emissive = '#000000',
  emissiveIntensity = 0,
}: {
  start: [number, number, number];
  end: [number, number, number];
  radius: number;
  color: string;
  emissive?: string;
  emissiveIntensity?: number;
}) {
  const { position, quaternion, length } = useMemo(() => {
    const vStart = new THREE.Vector3(...start);
    const vEnd = new THREE.Vector3(...end);
    const diff = new THREE.Vector3().subVectors(vEnd, vStart);
    const len = diff.length();
    const mid = new THREE.Vector3().addVectors(vStart, vEnd).multiplyScalar(0.5);
    const quat = new THREE.Quaternion();
    if (len > 1e-5) {
      quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.clone().normalize());
    }
    return { position: mid, quaternion: quat, length: len };
  }, [end, start]);

  if (length < 1e-4) return null;

  return (
    <mesh position={position} quaternion={quaternion}>
      <cylinderGeometry args={[radius, radius, length, 8]} />
      <meshStandardMaterial
        color={color}
        metalness={0.55}
        roughness={0.35}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
      />
    </mesh>
  );
}

/**
 * Terreno inclinado real: tanto la pradera de Sotará como el polígono del lote
 * siguen exactamente la pendiente en grados y dirección de caída del agua.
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
}: {
  vertices: PlotVertex[];
  centroid: Point2D;
  frame: LocalFrame;
  slopeConfig: TerrainSlopeConfig;
  showUnderground: boolean;
  satTexture: THREE.CanvasTexture | null;
  satData: StitchedSatelliteTexture | null;
  satAlignment: SatelliteAlignmentOffset;
}) {
  const { plotGeo, meadowGeo, satPatchGeo } = useMemo(() => {
    // 1. Malla del lote exacto
    let pGeo: THREE.BufferGeometry | null = null;
    if (vertices.length >= 3) {
      const shape = new THREE.Shape();
      shape.moveTo(vertices[0].pos.x, -vertices[0].pos.y);
      for (let i = 1; i < vertices.length; i++) {
        shape.lineTo(vertices[i].pos.x, -vertices[i].pos.y);
      }
      shape.closePath();
      const sg = new THREE.ShapeGeometry(shape, 4);
      sg.rotateX(-Math.PI / 2);
      const posAttr = sg.attributes.position;
      const uvs = new Float32Array(posAttr.count * 2);

      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vz = posAttr.getZ(i);
        const elev = getTerrainElevation({ x: vx, y: vz }, centroid, frame, slopeConfig);
        posAttr.setY(i, elev);
        if (satData) {
          const gps = shiftGpsByMeters(localToGps({ x: vx, y: vz }, frame), satAlignment, frame);
          const uv = computeVertexUvOnTileGrid(gps, satData.grid);
          uvs[i * 2] = uv.u;
          uvs[i * 2 + 1] = uv.v;
        }
      }
      posAttr.needsUpdate = true;
      if (satData) {
        sg.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      }
      sg.computeVertexNormals();
      pGeo = sg;
    }

    // 2. Ladera exterior de Sotará inclinada en el mismo plano
    const mGeo = new THREE.PlaneGeometry(160, 160, 24, 24);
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

    // 3. Parche satelital de contexto (70 m x 70 m) con UV Web Mercator exactas
    let patchGeo: THREE.BufferGeometry | null = null;
    if (satData) {
      const pg = new THREE.PlaneGeometry(72, 72, 24, 24);
      pg.rotateX(-Math.PI / 2);
      const pPos = pg.attributes.position;
      const pUvs = new Float32Array(pPos.count * 2);
      for (let i = 0; i < pPos.count; i++) {
        const vx = pPos.getX(i) + centroid.x;
        const vz = pPos.getZ(i) + centroid.y;
        const elev = getTerrainElevation({ x: vx, y: vz }, centroid, frame, slopeConfig) - 0.015;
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
  }, [centroid, frame, satAlignment, satData, slopeConfig, vertices]);

  useEffect(() => {
    return () => {
      plotGeo?.dispose();
      meadowGeo.dispose();
      satPatchGeo?.dispose();
    };
  }, [meadowGeo, plotGeo, satPatchGeo]);

  return (
    <group>
      <mesh geometry={meadowGeo} receiveShadow>
        <meshStandardMaterial
          color="#6d9258"
          roughness={0.95}
          transparent={showUnderground}
          opacity={showUnderground ? 0.32 : 1}
        />
      </mesh>

      {satTexture && satPatchGeo ? (
        <mesh geometry={satPatchGeo} receiveShadow>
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
          <mesh geometry={plotGeo} receiveShadow>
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

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  return (
    <sprite position={position} scale={[1.8, 0.45, 1]}>
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
}

function PostMesh({
  post,
  isSelected,
  showLabels,
  onSelect,
}: {
  post: PostSpec;
  isSelected: boolean;
  showLabels: boolean;
  onSelect: (id: string) => void;
}) {
  const isHeavy = post.role === 'corner' || post.role === 'header';
  const radius = isHeavy ? 0.082 : post.role === 'perimeter' ? 0.066 : 0.056;
  const topCapY = post.roofY + 0.08;
  const bottomY = post.groundY - post.embedDepthM;
  const totalHeight = Math.max(0.5, topCapY - bottomY);
  const centerY = (topCapY + bottomY) * 0.5;

  const baseColor =
    post.status === 'critical'
      ? '#dc2626'
      : isHeavy
        ? '#3b2213'
        : post.role === 'perimeter'
          ? '#5c3820'
          : '#7a5233';

  return (
    <group
      position={[post.pos.x, 0, post.pos.y]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(post.id);
      }}
    >
      <mesh position={[0, centerY, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[radius * 0.92, radius, totalHeight, 10]} />
        <meshStandardMaterial
          color={baseColor}
          roughness={0.82}
          emissive={post.status === 'critical' ? '#991b1b' : isSelected ? '#92400e' : '#000000'}
          emissiveIntensity={post.status === 'critical' ? 0.45 : isSelected ? 0.3 : 0}
        />
      </mesh>

      <mesh position={[0, post.groundY + 0.02, 0]} receiveShadow>
        <cylinderGeometry args={[radius * 1.45, radius * 1.65, 0.05, 12]} />
        <meshStandardMaterial color="#4a3828" roughness={0.95} />
      </mesh>

      {(post.status === 'critical' || post.status === 'warning' || isSelected) && (
        <mesh position={[0, post.roofY + 0.05, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[radius + 0.09, 0.024, 10, 20]} />
          <meshStandardMaterial
            color={
              post.status === 'critical'
                ? '#ef4444'
                : post.status === 'warning'
                  ? '#f59e0b'
                  : '#fbbf24'
            }
            emissive={post.status === 'critical' ? '#dc2626' : '#d97706'}
            emissiveIntensity={0.6}
          />
        </mesh>
      )}

      {showLabels && (post.role === 'corner' || post.status === 'critical' || isSelected) && (
        <PostLabelSprite
          text={`${post.id} · ${post.loadKg.toFixed(0)}kg`}
          bgColor={
            post.status === 'critical'
              ? '#dc2626'
              : isSelected
                ? '#d97706'
                : 'rgba(15, 23, 42, 0.85)'
          }
          position={[0, topCapY + 0.36, 0]}
        />
      )}
    </group>
  );
}

function GuyWireMesh({
  anchor,
  postRoofY,
  anchorGroundY,
}: {
  anchor: GuyWireAnchor;
  postRoofY: number;
  anchorGroundY: number;
}) {
  const attachY = postRoofY - 0.12;
  return (
    <group>
      <CylinderSegment
        start={[anchor.postPos.x, attachY, anchor.postPos.y]}
        end={[anchor.anchorPos.x, anchorGroundY + 0.05, anchor.anchorPos.y]}
        radius={0.011}
        color="#334155"
      />
      <mesh position={[anchor.anchorPos.x, anchorGroundY + 0.06, anchor.anchorPos.y]} castShadow>
        <boxGeometry args={[0.18, 0.14, 0.18]} />
        <meshStandardMaterial color="#64748b" roughness={0.9} />
      </mesh>
    </group>
  );
}

function PrimaryWireMesh({
  span,
  fromRoofY,
  toRoofY,
}: {
  span: WireSpan;
  fromRoofY: number;
  toRoofY: number;
}) {
  const isCritical = span.status === 'critical';
  const isWarning = span.status === 'warning';

  if (isCritical) {
    const segments = 4;
    const sagM = 0.16;
    const parts: { a: [number, number, number]; b: [number, number, number] }[] = [];
    for (let i = 0; i < segments; i++) {
      const t0 = i / segments;
      const t1 = (i + 1) / segments;
      const baseY0 = fromRoofY + (toRoofY - fromRoofY) * t0;
      const baseY1 = fromRoofY + (toRoofY - fromRoofY) * t1;
      const y0 = baseY0 - 4 * sagM * t0 * (1 - t0);
      const y1 = baseY1 - 4 * sagM * t1 * (1 - t1);
      parts.push({
        a: [
          span.from.x + (span.to.x - span.from.x) * t0,
          y0,
          span.from.y + (span.to.y - span.from.y) * t0,
        ],
        b: [
          span.from.x + (span.to.x - span.from.x) * t1,
          y1,
          span.from.y + (span.to.y - span.from.y) * t1,
        ],
      });
    }

    return (
      <group>
        {parts.map((p, idx) => (
          <CylinderSegment
            key={idx}
            start={p.a}
            end={p.b}
            radius={0.022}
            color="#ef4444"
            emissive="#dc2626"
            emissiveIntensity={0.6}
          />
        ))}
      </group>
    );
  }

  return (
    <CylinderSegment
      start={[span.from.x, fromRoofY, span.from.y]}
      end={[span.to.x, toRoofY, span.to.y]}
      radius={span.kind === 'perimeter_cable' ? 0.015 : 0.012}
      color={isWarning ? '#f59e0b' : '#475569'}
      emissive={isWarning ? '#d97706' : '#000000'}
      emissiveIntensity={isWarning ? 0.35 : 0}
    />
  );
}

function SecondaryRoofMesh({
  wires,
  getRoofYAt,
}: {
  wires: WireSpan[];
  getRoofYAt: (p: Point2D) => number;
}) {
  const geometry = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    const positions = new Float32Array(wires.length * 6);

    wires.forEach((w, idx) => {
      const base = idx * 6;
      positions[base] = w.from.x;
      positions[base + 1] = getRoofYAt(w.from) + 0.012;
      positions[base + 2] = w.from.y;
      positions[base + 3] = w.to.x;
      positions[base + 4] = getRoofYAt(w.to) + 0.012;
      positions[base + 5] = w.to.y;
    });

    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geom;
  }, [getRoofYAt, wires]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  if (wires.length === 0) return null;

  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color="#64748b" transparent opacity={0.55} />
    </lineSegments>
  );
}

function ClimbingPlantMesh({
  plant,
  groundY,
  roofY,
}: {
  plant: PlantNode;
  groundY: number;
  roofY: number;
}) {
  if (!plant.active) return null;

  const spanH = Math.max(1.2, roofY - groundY);
  const isMaracuya = plant.species === 'maracuya';
  const leafColor = isMaracuya ? '#228b3b' : '#2d7a47';
  const canopyAccent = isMaracuya ? '#32a84c' : '#5b4b8a';
  const fruitColor = isMaracuya ? '#facc15' : '#fb923c';

  return (
    <group position={[plant.pos.x, groundY, plant.pos.y]}>
      <mesh position={[0, spanH * 0.5, 0]}>
        <cylinderGeometry args={[0.006, 0.006, spanH, 5]} />
        <meshStandardMaterial color="#d4b483" roughness={0.9} />
      </mesh>

      <mesh position={[0.015, spanH * 0.48, 0.01]} castShadow>
        <cylinderGeometry args={[0.014, 0.022, spanH * 0.96, 6]} />
        <meshStandardMaterial color="#3f7d20" roughness={0.85} />
      </mesh>

      <mesh position={[0.06, spanH * 0.42, 0.03]} castShadow>
        <dodecahedronGeometry args={[0.11, 0]} />
        <meshStandardMaterial color={leafColor} roughness={0.8} />
      </mesh>
      <mesh position={[-0.05, spanH * 0.68, -0.04]} castShadow>
        <dodecahedronGeometry args={[0.13, 0]} />
        <meshStandardMaterial color={leafColor} roughness={0.8} />
      </mesh>

      <mesh position={[0, spanH + 0.03, 0]} scale={[1, 0.24, 1]} castShadow receiveShadow>
        <dodecahedronGeometry args={[0.92, 1]} />
        <meshStandardMaterial color={leafColor} roughness={0.85} transparent opacity={0.82} />
      </mesh>
      <mesh position={[0.25, spanH + 0.07, -0.2]} scale={[1, 0.25, 1]}>
        <dodecahedronGeometry args={[0.52, 0]} />
        <meshStandardMaterial color={canopyAccent} roughness={0.85} transparent opacity={0.75} />
      </mesh>

      <mesh position={[0.32, spanH - 0.14, 0.18]}>
        <sphereGeometry args={[0.055, 8, 8]} />
        <meshStandardMaterial color={fruitColor} roughness={0.35} />
      </mesh>
      <mesh position={[-0.28, spanH - 0.16, -0.22]}>
        <sphereGeometry args={[0.05, 8, 8]} />
        <meshStandardMaterial color={fruitColor} roughness={0.35} />
      </mesh>
      <mesh position={[0.08, spanH - 0.15, -0.34]}>
        <sphereGeometry args={[0.052, 8, 8]} />
        <meshStandardMaterial color={fruitColor} roughness={0.35} />
      </mesh>

      {plant.overlapSeverity !== 'none' && (
        <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.26, 0.34, 20]} />
          <meshBasicMaterial
            color={plant.overlapSeverity === 'danger' ? '#dc2626' : '#f59e0b'}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  );
}

/**
 * Obstáculo real en 3D (árbol con sombra solar real, piedra o zona húmeda).
 */
function ObstacleMesh3D({
  obstacle,
  groundY,
}: {
  obstacle: TerrainObstacle;
  groundY: number;
}) {
  if (obstacle.kind === 'tree') {
    const trunkH = Math.max(2.2, obstacle.heightM * 0.55);
    const crownR = Math.max(1.0, obstacle.radiusM * 0.95);
    return (
      <group position={[obstacle.pos.x, groundY, obstacle.pos.y]}>
        <mesh position={[0, trunkH * 0.5, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.14, 0.22, trunkH, 8]} />
          <meshStandardMaterial color="#5c3a21" roughness={0.95} />
        </mesh>
        <mesh position={[0, trunkH + crownR * 0.65, 0]} castShadow receiveShadow>
          <dodecahedronGeometry args={[crownR, 1]} />
          <meshStandardMaterial color="#166534" roughness={0.85} />
        </mesh>
        <mesh position={[crownR * 0.45, trunkH + crownR * 0.35, -crownR * 0.3]} castShadow>
          <dodecahedronGeometry args={[crownR * 0.65, 1]} />
          <meshStandardMaterial color="#15803d" roughness={0.85} />
        </mesh>
      </group>
    );
  }

  if (obstacle.kind === 'rock') {
    const rockR = Math.max(0.45, obstacle.radiusM * 0.72);
    return (
      <group position={[obstacle.pos.x, groundY, obstacle.pos.y]}>
        <mesh position={[0, rockR * 0.38, 0]} scale={[1.15, 0.65, 0.95]} castShadow receiveShadow>
          <dodecahedronGeometry args={[rockR, 0]} />
          <meshStandardMaterial color="#64748b" roughness={0.92} />
        </mesh>
      </group>
    );
  }

  // Zona húmeda / encharcamiento
  return (
    <group position={[obstacle.pos.x, groundY + 0.03, obstacle.pos.y]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[obstacle.radiusM, 24]} />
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
  obstacles,
  solarConfig,
  solarPos,
  satAlignment,
  selectedPostId,
  onSelectPost,
}: TrellisScene3DProps) {
  const [cameraMode, setCameraMode] = useState<CameraMode3D>('orbit');
  const [orbitPresetKey, setOrbitPresetKey] = useState('iso-0');
  const [showUnderground, setShowUnderground] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [useSatelliteTexture, setUseSatelliteTexture] = useState(false);
  const [satStatus, setSatStatus] = useState<'idle' | 'loading' | 'ready' | 'fallback'>('idle');
  const [satData, setSatData] = useState<StitchedSatelliteTexture | null>(null);
  const [satTexture, setSatTexture] = useState<THREE.CanvasTexture | null>(null);
  const [autoWalk, setAutoWalk] = useState(false);
  const [aisleIdx, setAisleIdx] = useState(0);

  // Descargar tiles de Esri en un canvas offscreen cuando se activa "Textura Satelital"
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

    // Esquinas del parche de 72 m x 72 m centrado en el lote (+ margen para desfase)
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

    fetchEsriSatelliteCanvas(patchGpsCorners, 18)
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
  }, [frame, metrics.centroid.x, metrics.centroid.y, satAlignment, useSatelliteTexture]);

  useEffect(() => {
    return () => {
      satTexture?.dispose();
    };
  }, [satTexture]);

  const polygonPts = useMemo(() => vertices.map((v) => v.pos), [vertices]);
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

  // Posición real del sol en la escena 3D según latitud 2.19° N, hora y época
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
    for (let i = 0; i < rows.length - 1; i++) {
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
        shadows
        dpr={[1, 2]}
        camera={{
          fov: 48,
          near: 0.1,
          far: 240,
          position: [metrics.centroid.x - 17, 13, metrics.centroid.y + 21],
        }}
        onPointerMissed={() => onSelectPost(null)}
      >
        <color attach="background" args={[skyColor]} />
        <fog attach="fog" args={[skyColor, 50, 145]} />

        {/* Iluminación solar astronómica real para Sotará, Cauca (2.19° N) */}
        <ambientLight intensity={0.34} />
        <hemisphereLight args={[skyColor, '#6b5139', 0.55]} />
        <directionalLight
          position={sunLightPos}
          color={sunLightColor}
          intensity={sunIntensity}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-bias={-0.0005}
          shadow-camera-left={-32}
          shadow-camera-right={32}
          shadow-camera-top={32}
          shadow-camera-bottom={-32}
          shadow-camera-near={1}
          shadow-camera-far={120}
        />

        {/* Orbe solar visible en el cielo siguiendo la trayectoria real */}
        {solarPos.isDaylight && (
          <mesh position={sunLightPos}>
            <sphereGeometry args={[1.4, 16, 16]} />
            <meshBasicMaterial color={isLowSun ? '#fb923c' : '#fde047'} />
          </mesh>
        )}

        {/* Terreno inclinado real (con Textura Satelital opcional o fallback color tierra) */}
        <PlotTerrainMesh
          vertices={vertices}
          centroid={metrics.centroid}
          frame={frame}
          slopeConfig={slopeConfig}
          showUnderground={showUnderground}
          satTexture={satTexture}
          satData={satData}
          satAlignment={satAlignment}
        />

        {/* Obstáculos reales en 3D (árboles con sombra, piedras, zonas húmedas) */}
        {obstacles.map((obs) => (
          <ObstacleMesh3D key={obs.id} obstacle={obs} groundY={getGroundYAt(obs.pos)} />
        ))}

        {/* Postes estructurales ajustados a la pendiente */}
        {structure.posts.map((post) => (
          <PostMesh
            key={post.id}
            post={post}
            isSelected={selectedPostId === post.id}
            showLabels={showLabels}
            onSelect={(id) => onSelectPost(selectedPostId === id ? null : id)}
          />
        ))}

        {/* Tensores / vientos diagonales */}
        {structure.anchors.map((anc) => (
          <GuyWireMesh
            key={anc.id}
            anchor={anc}
            postRoofY={getRoofYAt(anc.postPos)}
            anchorGroundY={getGroundYAt(anc.anchorPos)}
          />
        ))}

        {/* Alambres principales calibre 12 */}
        {structure.primaryWires.map((span) => (
          <PrimaryWireMesh
            key={span.id}
            span={span}
            fromRoofY={getRoofYAt(span.from)}
            toRoofY={getRoofYAt(span.to)}
          />
        ))}

        {/* Malla secundaria calibre 14/16 cada 60 cm */}
        <SecondaryRoofMesh wires={structure.secondaryWires} getRoofYAt={getRoofYAt} />

        {/* Plántulas trepando desde el suelo inclinado hasta el techo */}
        {plantingLayout.plants.map((plant) => (
          <ClimbingPlantMesh
            key={plant.slotKey}
            plant={plant}
            groundY={getGroundYAt(plant.pos)}
            roofY={getRoofYAt(plant.pos)}
          />
        ))}

        {/* Cámara orbital o caminata en primera persona */}
        {cameraMode === 'orbit' ? (
          <>
            <OrbitCameraPresetSync presetKey={orbitPresetKey} centroid={metrics.centroid} />
            <OrbitControls
              makeDefault
              target={[metrics.centroid.x, 1.1, metrics.centroid.y]}
              enableDamping
              dampingFactor={0.08}
              minDistance={3}
              maxDistance={65}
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

      {/* HUD superior izquierdo: Modo de cámara 3D + indicador solar + alertas */}
      <div className="absolute top-3 left-3 flex flex-col items-start gap-2">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white/94 p-1.5 shadow-sm backdrop-blur-xs">
          <button
            type="button"
            onClick={() => {
              setCameraMode('orbit');
              setAutoWalk(false);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
              cameraMode === 'orbit'
                ? 'bg-emerald-700 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Orbit className="h-3.5 w-3.5" />
            <span>Órbita 3D</span>
          </button>

          <button
            type="button"
            onClick={() => setCameraMode('walk')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
              cameraMode === 'walk'
                ? 'bg-emerald-700 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Footprints className="h-3.5 w-3.5" />
            <span>Caminar surcos</span>
          </button>

          <div className="h-4 w-px bg-slate-200" />

          <button
            type="button"
            onClick={() => setUseSatelliteTexture((v) => !v)}
            title="Proyectar tiles de Esri World Imagery sobre la malla 3D del terreno"
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
              useSatelliteTexture
                ? 'bg-sky-700 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Satellite className="h-3.5 w-3.5" />
            <span>
              {satStatus === 'loading' ? 'Cargando...' : 'Textura Satelital'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowUnderground((v) => !v)}
            title="Hacer el terreno semitransparente para ver el enterrado de postes"
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
              showUnderground
                ? 'bg-amber-100 text-amber-900'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Enterrado</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLabels((v) => !v)}
            className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
              showLabels ? 'bg-slate-200/80 text-slate-800' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >
            Etiquetas
          </button>

          <div className="h-4 w-px bg-slate-200" />

          <span className="inline-flex items-center gap-1 px-1.5 font-mono-tabular text-[11px] font-bold text-amber-800">
            <Sun className="h-3.5 w-3.5 text-amber-500" />
            {formatSolarHour(solarConfig.hourOfDay)}
          </span>
        </div>

        {satStatus === 'fallback' && useSatelliteTexture && (
          <div className="rounded-xl border border-amber-300 bg-amber-50/95 px-3 py-1.5 text-[11px] font-semibold text-amber-950 shadow-xs">
            Sin acceso a tiles satelitales (red/CORS) — usando color tierra de respaldo.
          </div>
        )}

        {satStatus === 'ready' && useSatelliteTexture && (
          <div className="pointer-events-none rounded-lg bg-slate-900/75 px-2 py-1 text-[10px] font-medium text-white">
            Textura 3D: © Esri World Imagery
          </div>
        )}

        {structure.stats.hasCriticalAlerts && (
          <div className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50/95 px-3 py-1.5 text-xs font-semibold text-red-900 shadow-xs backdrop-blur-xs">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            <span>
              Tramos/postes críticos en rojo ({structure.stats.criticalSpanCount} vanos ·{' '}
              {structure.stats.criticalPostCount} postes)
            </span>
          </div>
        )}
      </div>

      {/* Controles inferiores de cámara 3D */}
      <div className="pointer-events-none absolute right-3 bottom-3 left-3 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/90 bg-white/94 px-3 py-1.5 text-[11px] text-slate-600 shadow-xs backdrop-blur-xs">
          {cameraMode === 'orbit' ? (
            <>
              <Compass className="h-3.5 w-3.5 text-emerald-700" />
              <span>
                Pendiente {slopeConfig.slopeDeg}° ({slopeConfig.roofMode === 'level' ? 'nivelado' : 'paralelo'}) · Sol {solarPos.altitudeDeg.toFixed(0)}°
              </span>
            </>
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

        {cameraMode === 'orbit' && (
          <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-slate-200 bg-white/94 p-1 text-[11px] font-semibold text-slate-700 shadow-xs">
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
  );
}
