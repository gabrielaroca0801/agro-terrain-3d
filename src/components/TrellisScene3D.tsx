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
} from 'lucide-react';
import type { PlotVertex, Point2D, PolygonMetrics } from '../geo';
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
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  selectedPostId: string | null;
  onSelectPost: (postId: string | null) => void;
}

/**
 * Crea un segmento cilíndrico 3D entre dos puntos `start` y `end` en coordenadas Three.js.
 */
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
 * Suelo del lote proyectado exactamente desde los vértices del polígono local (x, y) -> (x, 0, y).
 */
function PlotTerrainMesh({
  vertices,
  showUnderground,
}: {
  vertices: PlotVertex[];
  showUnderground: boolean;
}) {
  const geometry = useMemo(() => {
    if (vertices.length < 3) return null;
    const shape = new THREE.Shape();
    shape.moveTo(vertices[0].pos.x, -vertices[0].pos.y);
    for (let i = 1; i < vertices.length; i++) {
      shape.lineTo(vertices[i].pos.x, -vertices[i].pos.y);
    }
    shape.closePath();
    return new THREE.ShapeGeometry(shape);
  }, [vertices]);

  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  if (!geometry) return null;

  return (
    <group>
      {/* Pradera exterior de Sotará */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[14, -0.04, 8]} receiveShadow>
        <planeGeometry args={[180, 180]} />
        <meshStandardMaterial
          color="#6d9258"
          roughness={0.95}
          transparent={showUnderground}
          opacity={showUnderground ? 0.35 : 1}
        />
      </mesh>

      {/* Terreno labrado del lote exacto */}
      <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <meshStandardMaterial
          color="#6b5139"
          roughness={0.92}
          transparent={showUnderground}
          opacity={showUnderground ? 0.45 : 1}
        />
      </mesh>
    </group>
  );
}

/**
 * Etiqueta WebGL nativa en sprite (evita portales DOM secundarios en React 19).
 */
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

/**
 * Poste estructural con profundidad de enterrado real y alerta visual si está sobrecargado.
 */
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
  const topCapY = post.heightM + 0.08;
  const bottomY = -post.embedDepthM;
  const totalHeight = topCapY - bottomY;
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
      {/* Cuerpo completo del poste (incluye tramo enterrado) */}
      <mesh position={[0, centerY, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[radius * 0.92, radius, totalHeight, 10]} />
        <meshStandardMaterial
          color={baseColor}
          roughness={0.82}
          emissive={post.status === 'critical' ? '#991b1b' : isSelected ? '#92400e' : '#000000'}
          emissiveIntensity={post.status === 'critical' ? 0.45 : isSelected ? 0.3 : 0}
        />
      </mesh>

      {/* Base a ras de tierra / compactado */}
      <mesh position={[0, 0.02, 0]} receiveShadow>
        <cylinderGeometry args={[radius * 1.45, radius * 1.65, 0.04, 12]} />
        <meshStandardMaterial color="#4a3828" roughness={0.95} />
      </mesh>

      {/* Aro de alerta crítica o selección en la parte superior */}
      {(post.status === 'critical' || post.status === 'warning' || isSelected) && (
        <mesh position={[0, post.heightM + 0.05, 0]} rotation={[Math.PI / 2, 0, 0]}>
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

      {/* Etiqueta WebGL para esquineros, seleccionados o postes críticos */}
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

/**
 * Tensor / viento diagonal desde la cabeza del poste hasta el anclaje (muerto) en el suelo.
 */
function GuyWireMesh({
  anchor,
  canopyHeightM,
}: {
  anchor: GuyWireAnchor;
  canopyHeightM: number;
}) {
  const attachY = Math.max(1.5, canopyHeightM - 0.12);
  return (
    <group>
      <CylinderSegment
        start={[anchor.postPos.x, attachY, anchor.postPos.y]}
        end={[anchor.anchorPos.x, 0.05, anchor.anchorPos.y]}
        radius={0.011}
        color="#334155"
      />
      {/* Anclaje / muerto semienterrado */}
      <mesh position={[anchor.anchorPos.x, 0.06, anchor.anchorPos.y]} castShadow>
        <boxGeometry args={[0.18, 0.14, 0.18]} />
        <meshStandardMaterial color="#64748b" roughness={0.9} />
      </mesh>
    </group>
  );
}

/**
 * Alambre principal calibre 12. Si el tramo es crítico, se dibuja en rojo con flecha/pandeo visible.
 */
function PrimaryWireMesh({
  span,
  canopyHeightM,
}: {
  span: WireSpan;
  canopyHeightM: number;
}) {
  const isCritical = span.status === 'critical';
  const isWarning = span.status === 'warning';

  if (isCritical) {
    // Mostrar pandeo visual en rojo (4 sub-segmentos parabólicos) para destacar sobrecarga/vano largo
    const segments = 4;
    const sagM = 0.16;
    const parts: { a: [number, number, number]; b: [number, number, number] }[] = [];
    for (let i = 0; i < segments; i++) {
      const t0 = i / segments;
      const t1 = (i + 1) / segments;
      const y0 = canopyHeightM - 4 * sagM * t0 * (1 - t0);
      const y1 = canopyHeightM - 4 * sagM * t1 * (1 - t1);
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
      start={[span.from.x, canopyHeightM, span.from.y]}
      end={[span.to.x, canopyHeightM, span.to.y]}
      radius={span.kind === 'perimeter_cable' ? 0.015 : 0.012}
      color={isWarning ? '#f59e0b' : '#475569'}
      emissive={isWarning ? '#d97706' : '#000000'}
      emissiveIntensity={isWarning ? 0.35 : 0}
    />
  );
}

/**
 * Malla secundaria calibre 14/16 formando el techo cada 60 cm (un solo BufferGeometry para 60 FPS).
 */
function SecondaryRoofMesh({
  wires,
  canopyHeightM,
}: {
  wires: WireSpan[];
  canopyHeightM: number;
}) {
  const geometry = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    const positions = new Float32Array(wires.length * 6);
    const y = canopyHeightM + 0.012;

    wires.forEach((w, idx) => {
      const base = idx * 6;
      positions[base] = w.from.x;
      positions[base + 1] = y;
      positions[base + 2] = w.from.y;
      positions[base + 3] = w.to.x;
      positions[base + 4] = y;
      positions[base + 5] = w.to.y;
    });

    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geom;
  }, [canopyHeightM, wires]);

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

/**
 * Plántula de maracuyá o granadilla trepando por su guía vertical hasta el techo de alambre,
 * con follaje en el emparrado y frutos colgando debajo.
 */
function ClimbingPlantMesh({
  plant,
  canopyHeightM,
}: {
  plant: PlantNode;
  canopyHeightM: number;
}) {
  if (!plant.active) return null;

  const isMaracuya = plant.species === 'maracuya';
  const leafColor = isMaracuya ? '#228b3b' : '#2d7a47';
  const canopyAccent = isMaracuya ? '#32a84c' : '#5b4b8a';
  const fruitColor = isMaracuya ? '#facc15' : '#fb923c';

  return (
    <group position={[plant.pos.x, 0, plant.pos.y]}>
      {/* Tutor / fibra vertical hasta el techo */}
      <mesh position={[0, canopyHeightM * 0.5, 0]}>
        <cylinderGeometry args={[0.006, 0.006, canopyHeightM, 5]} />
        <meshStandardMaterial color="#d4b483" roughness={0.9} />
      </mesh>

      {/* Tallo trepador verde */}
      <mesh position={[0.015, canopyHeightM * 0.48, 0.01]} castShadow>
        <cylinderGeometry args={[0.014, 0.022, canopyHeightM * 0.96, 6]} />
        <meshStandardMaterial color="#3f7d20" roughness={0.85} />
      </mesh>

      {/* Hojas trepando a media altura */}
      <mesh position={[0.06, canopyHeightM * 0.42, 0.03]} castShadow>
        <dodecahedronGeometry args={[0.11, 0]} />
        <meshStandardMaterial color={leafColor} roughness={0.8} />
      </mesh>
      <mesh position={[-0.05, canopyHeightM * 0.68, -0.04]} castShadow>
        <dodecahedronGeometry args={[0.13, 0]} />
        <meshStandardMaterial color={leafColor} roughness={0.8} />
      </mesh>

      {/* Copa extendida sobre el techo de alambre */}
      <mesh position={[0, canopyHeightM + 0.03, 0]} scale={[1, 0.24, 1]} castShadow>
        <dodecahedronGeometry args={[0.92, 1]} />
        <meshStandardMaterial
          color={leafColor}
          roughness={0.85}
          transparent
          opacity={0.78}
        />
      </mesh>
      <mesh position={[0.25, canopyHeightM + 0.07, -0.2]} scale={[1, 0.25, 1]}>
        <dodecahedronGeometry args={[0.52, 0]} />
        <meshStandardMaterial color={canopyAccent} roughness={0.85} transparent opacity={0.72} />
      </mesh>

      {/* Frutos colgando bajo el emparrado */}
      <mesh position={[0.32, canopyHeightM - 0.14, 0.18]}>
        <sphereGeometry args={[0.055, 8, 8]} />
        <meshStandardMaterial color={fruitColor} roughness={0.35} />
      </mesh>
      <mesh position={[-0.28, canopyHeightM - 0.16, -0.22]}>
        <sphereGeometry args={[0.05, 8, 8]} />
        <meshStandardMaterial color={fruitColor} roughness={0.35} />
      </mesh>
      <mesh position={[0.08, canopyHeightM - 0.15, -0.34]}>
        <sphereGeometry args={[0.052, 8, 8]} />
        <meshStandardMaterial color={fruitColor} roughness={0.35} />
      </mesh>

      {/* Aro de alerta en el suelo si hay riesgo de sombra/hongos (< 2.3 m) */}
      {plant.overlapSeverity !== 'none' && (
        <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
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
 * Controlador de cámara en primera persona caminando por los pasillos entre surcos.
 * Soporta teclado (WASD / flechas), arrastrar el ratón para mirar alrededor y recorrido automático.
 */
function FirstPersonAisleController({
  aisleStart,
  aisleEnd,
  autoWalk,
}: {
  aisleStart: Point2D;
  aisleEnd: Point2D;
  autoWalk: boolean;
}) {
  const { camera, gl } = useThree();
  const keysRef = useRef<Record<string, boolean>>({});
  const draggingRef = useRef(false);
  const lastPtrRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const yawRef = useRef(0);
  const pitchRef = useRef(0.06);
  const autoProgressRef = useRef(0);
  const autoDirRef = useRef(1);

  // Ubicar cámara al inicio del pasillo seleccionado mirando a lo largo del surco
  useEffect(() => {
    const dx = aisleEnd.x - aisleStart.x;
    const dz = aisleEnd.y - aisleStart.y;
    camera.position.set(aisleStart.x, 1.62, aisleStart.y);
    yawRef.current = Math.atan2(-dx, -dz);
    pitchRef.current = 0.08;
    autoProgressRef.current = 0.05;
    autoDirRef.current = 1;
  }, [aisleEnd.x, aisleEnd.y, aisleStart.x, aisleStart.y, camera]);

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
      const aisleLen = Math.max(2, Math.hypot(aisleEnd.x - aisleStart.x, aisleEnd.y - aisleStart.y));
      autoProgressRef.current += (dt * 1.9 * autoDirRef.current) / aisleLen;
      if (autoProgressRef.current >= 0.94) {
        autoProgressRef.current = 0.94;
        autoDirRef.current = -1;
      } else if (autoProgressRef.current <= 0.06) {
        autoProgressRef.current = 0.06;
        autoDirRef.current = 1;
      }
      const t = autoProgressRef.current;
      camera.position.x = aisleStart.x + (aisleEnd.x - aisleStart.x) * t;
      camera.position.z = aisleStart.y + (aisleEnd.y - aisleStart.y) * t;
      camera.position.y = 1.62 + Math.sin(t * 28) * 0.025;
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
    camera.position.y = 1.62;
  });

  return null;
}

/**
 * Componente auxiliar para posicionar la cámara orbital en vistas predefinidas.
 */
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
  plantingLayout,
  structure,
  selectedPostId,
  onSelectPost,
}: TrellisScene3DProps) {
  const [cameraMode, setCameraMode] = useState<CameraMode3D>('orbit');
  const [orbitPresetKey, setOrbitPresetKey] = useState('iso-0');
  const [showUnderground, setShowUnderground] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [autoWalk, setAutoWalk] = useState(false);
  const [aisleIdx, setAisleIdx] = useState(0);

  // Calcular pasillos transitables entre surcos adyacentes para la cámara en primera persona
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
          far: 220,
          position: [metrics.centroid.x - 17, 13, metrics.centroid.y + 21],
        }}
        onPointerMissed={() => onSelectPost(null)}
      >
        <color attach="background" args={['#dbeafe']} />
        <fog attach="fog" args={['#dbeafe', 45, 130]} />

        {/* Iluminación natural andina (Sotará, Cauca) */}
        <ambientLight intensity={0.45} />
        <hemisphereLight args={['#e0f2fe', '#6b5139', 0.65]} />
        <directionalLight
          position={[metrics.centroid.x + 18, 26, metrics.centroid.y - 12]}
          intensity={1.35}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-camera-left={-30}
          shadow-camera-right={30}
          shadow-camera-top={30}
          shadow-camera-bottom={-30}
        />

        {/* Terreno y polígono exacto */}
        <PlotTerrainMesh vertices={vertices} showUnderground={showUnderground} />

        {/* Postes estructurales */}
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
            canopyHeightM={structure.config.canopyHeightM}
          />
        ))}

        {/* Alambres principales calibre 12 */}
        {structure.primaryWires.map((span) => (
          <PrimaryWireMesh
            key={span.id}
            span={span}
            canopyHeightM={structure.config.canopyHeightM}
          />
        ))}

        {/* Malla secundaria calibre 14/16 cada 60 cm */}
        <SecondaryRoofMesh
          wires={structure.secondaryWires}
          canopyHeightM={structure.config.canopyHeightM}
        />

        {/* Plántulas trepando por sus tutores hasta el techo */}
        {plantingLayout.plants.map((plant) => (
          <ClimbingPlantMesh
            key={plant.slotKey}
            plant={plant}
            canopyHeightM={structure.config.canopyHeightM}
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
          />
        )}
      </Canvas>

      {/* HUD superior izquierdo: Modo de cámara 3D + alertas críticas */}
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
            onClick={() => setShowUnderground((v) => !v)}
            title="Hacer el terreno semitransparente para ver el enterrado de postes"
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
              showUnderground
                ? 'bg-amber-100 text-amber-900'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Enterrado ({structure.config.embedDepthM.toFixed(2)}m)</span>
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
        </div>

        {structure.stats.hasCriticalAlerts && (
          <div className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50/95 px-3 py-1.5 text-xs font-semibold text-red-900 shadow-xs backdrop-blur-xs">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            <span>
              Tramos/postes críticos en rojo ({structure.stats.criticalSpanCount} vanos ·{' '}
              {structure.stats.criticalPostCount} postes) — agregar poste intermedio
            </span>
          </div>
        )}
      </div>

      {/* Controles inferiores de cámara 3D */}
      <div className="absolute right-3 bottom-3 left-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/90 bg-white/94 px-3 py-1.5 text-[11px] text-slate-600 shadow-xs backdrop-blur-xs">
          {cameraMode === 'orbit' ? (
            <>
              <Compass className="h-3.5 w-3.5 text-emerald-700" />
              <span>Arrastra para rotar · Rueda para zoom · Clic en poste para ver carga</span>
            </>
          ) : (
            <>
              <span className="font-semibold text-emerald-900">1ª Persona (1.62m):</span>
              <span>WASD / Flechas caminan · Arrastra para mirar el techo</span>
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
