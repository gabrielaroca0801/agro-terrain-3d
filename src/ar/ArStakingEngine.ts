/**
 * Motor nativo Three.js para Replanteo AR con 3 modos independientes:
 *   1. 'webxr'          — WebXR nativo ('immersive-ar', makeXRCompatible, optionalFeatures hit-test/dom-overlay/local-floor)
 *   2. 'camera-sensors' — Cámara trasera real (getUserMedia <video>) + Giroscopio/Brújula (DeviceOrientationEvent)
 *   3. 'simulator'      — Simulador AR en 1ª persona (1.60 m, WASD/Flechas/D-pad + arrastre táctil/mouse sin pointerLock)
 *
 * Garantiza un único WebGLRenderer sin fugas, limpieza estricta (session.end, setAnimationLoop(null),
 * renderer.dispose, stream tracks stop) y telemetría de pasos + FPS en vivo.
 */

import * as THREE from 'three';
import {
  NEAR_TARGET_HALO_M,
  findNearestPendingTarget,
  localToArWorld,
  type ArAnchorTransform,
  type ArTargetFilter,
  type ArTargetPoint,
  type FieldWorkStatus,
  type NearestTargetGuide,
  type Vec3,
} from './arMath';
import { DEFAULT_CAMERA_HEIGHT_M, clampCameraHeightMeters } from './fieldCalibration';
import {
  LowPassOrientationFilter,
  type ArTrackingBackend,
  type ArTrackingPose,
  type ArTrackingQuality,
  type QuaternionLike,
} from './trackingBridge';
import { resolveHorizontalForwardDirection } from './pdrTracker';

export type ArEngineMode = 'webxr' | 'camera-sensors' | 'aruco-optical' | 'simulator';

export interface ArOpticalPoseSample {
  locked: boolean;
  state: 'searching' | 'optical-locked' | 'gyro-hold';
  position: Vec3;
  quaternion: QuaternionLike;
}

export interface ArWireSegment {
  fromX: number;
  fromZ: number;
  fromTerrainY: number;
  fromRoofH: number;
  toX: number;
  toZ: number;
  toTerrainY: number;
  toRoofH: number;
  isPrimary: boolean;
}

export interface ArPerimeterVertex {
  id: string;
  localX: number;
  localZ: number;
  terrainY: number;
}

export interface ArSceneData {
  targets: ArTargetPoint[];
  perimeter: ArPerimeterVertex[];
  wires: ArWireSegment[];
  statuses: Record<string, FieldWorkStatus>;
  filter: ArTargetFilter;
  hideDone: boolean;
  showGhostStructure: boolean;
  followTerrainElevation: boolean;
  anchor: ArAnchorTransform | null;
  pendingP1Pos: Vec3 | null;
}

export interface ArFrameTelemetry {
  reticleValid: boolean;
  reticleMode: 'hit-test' | 'fallback-2m' | 'simulator' | 'none';
  reticlePos: Vec3;
  cameraPos: Vec3;
  /** Inclinación vertical en grados (+ arriba, - abajo) para el clinómetro en vivo */
  pitchDeg: number;
  /** Rumbo horizontal en grados [0..360) */
  headingDeg: number;
  trackingBackend: ArTrackingBackend;
  trackingQuality: ArTrackingQuality;
  nearestGuide: NearestTargetGuide | null;
  fps: number;
  sensorActive: boolean;
}

export interface ArEngineCallbacks {
  onTelemetry: (t: ArFrameTelemetry) => void;
  onLog?: (step: string) => void;
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        const map = (m as THREE.SpriteMaterial).map;
        if (map) map.dispose();
        m.dispose();
      }
    } else if (mat) {
      const map = (mat as THREE.SpriteMaterial).map;
      if (map) map.dispose();
      mat.dispose();
    }
  });
}

function createFloatingLabelSprite(
  text: string,
  bgColor: string,
  textColor = '#ffffff',
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 16);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.font = '800 30px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(0.46, 0.13, 1);
  sprite.renderOrder = 10;
  return sprite;
}

// Cuaterniones reutilizables para convertir DeviceOrientationEvent -> cámara Three.js (sin allocs por frame)
const ZEE_AXIS = new THREE.Vector3(0, 0, 1);
const Q_SCREEN_ADJUST = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90° sobre X
const Q_ORIENT_TMP = new THREE.Quaternion();
const Q_HEADING_TMP = new THREE.Quaternion();
const EULER_TMP = new THREE.Euler();
const UP_AXIS = new THREE.Vector3(0, 1, 0);

export class ArStakingEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private mode: ArEngineMode = 'simulator';
  private disposed = false;

  // Grupos principales de escena (geometrías ligeras sin sombras pesadas)
  private simulatorEnvGroup = new THREE.Group();
  private reticleGroup = new THREE.Group();
  private reticleRingMat: THREE.MeshBasicMaterial;
  private reticleDotMat: THREE.MeshBasicMaterial;
  private pendingP1Group = new THREE.Group();
  private layoutGroup = new THREE.Group();
  private activeHaloMesh: THREE.Mesh;
  private activeHaloMat: THREE.MeshBasicMaterial;
  private activeAtHoleMesh: THREE.Mesh;

  // Estado WebXR nativo
  private xrSession: XRSession | null = null;
  private xrHitTestSource: XRHitTestSource | null = null;
  private xrRefSpace: XRReferenceSpace | null = null;
  private onSessionEndCb: (() => void) | null = null;
  private loggedFirstLoopFrame = false;

  // Estado Modo 2: Cámara Live + Sensores PDR (Podómetro + Brújula suavizado con filtro pasa-bajos)
  private cameraHeightMeters = DEFAULT_CAMERA_HEIGHT_M;
  private sensorPos = new THREE.Vector3(0, DEFAULT_CAMERA_HEIGHT_M, 0);
  private sensorFloorY = 0;
  private sensorHeadingOffsetDeg = 0;
  private sensorPosProvider:
    | ((nowMs: number) => { x: number; z: number; terrainY?: number } | null)
    | null = null;
  private opticalPoseProvider:
    | ((nowMs: number, gyroQuat: QuaternionLike | null) => ArOpticalPoseSample | null)
    | null = null;
  private opticalLockState: 'searching' | 'optical-locked' | 'gyro-hold' = 'searching';
  private lastCamForwardXZ = { x: 0, z: -1 };
  private readonly forwardVecTmp = new THREE.Vector3();
  private hasDeviceOrientation = false;
  private orientationFilter = new LowPassOrientationFilter(0.22);
  private deviceEuler = { alpha: 0, beta: Math.PI / 2, gamma: 0 };
  private manualSensorYaw = -Math.PI / 2;
  private manualSensorPitch = -0.15;
  private lastPitchDeg = 0;
  private lastHeadingDeg = 0;

  // Estado Modo 3: Simulador AR (1ª persona 1.60 m, sin pointerLock)
  private simPos = new THREE.Vector3(-1.2, 1.6, 2.2);
  private simYaw = -Math.PI * 0.42;
  private simPitch = -0.34;
  private keysPressed = new Set<string>();
  private padInput = { forward: 0, strafe: 0 };
  private isDragging = false;
  private lastPointer = { x: 0, y: 0 };
  private lastFrameTime = performance.now();

  // Conteo real de FPS
  private fpsFrames = 0;
  private fpsLastSample = performance.now();
  private currentFps = 0;

  // Retícula y telemetría
  private reticleValid = false;
  private reticleMode: ArFrameTelemetry['reticleMode'] = 'none';
  private reticlePos: Vec3 = { x: 0, y: 0, z: 0 };
  private lastTelemetryEmit = 0;
  private callbacks: ArEngineCallbacks;

  // Datos actuales del lote
  private sceneData: ArSceneData = {
    targets: [],
    perimeter: [],
    wires: [],
    statuses: {},
    filter: 'all',
    hideDone: false,
    showGhostStructure: true,
    followTerrainElevation: true,
    anchor: null,
    pendingP1Pos: null,
  };

  private resizeObserver: ResizeObserver;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: () => void;
  private boundDeviceOrientation: (e: DeviceOrientationEvent) => void;

  constructor(container: HTMLElement, callbacks: ArEngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.callbacks.onLog?.('Iniciando GL');

    // Configuración WebGLRenderer estricta para máxima compatibilidad Android WebXR
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setSize(
      Math.max(1, container.clientWidth),
      Math.max(1, container.clientHeight),
    );
    this.renderer.xr.enabled = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.background = 'transparent';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = null;

    this.camera = new THREE.PerspectiveCamera(
      68,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.05,
      120,
    );

    // Iluminación ligera sin shadow maps
    const hemi = new THREE.HemisphereLight('#ffffff', '#6b7b63', 1.15);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight('#fff8eb', 0.85);
    dir.position.set(12, 22, 10);
    this.scene.add(dir);

    // 1. Entorno ligero del Simulador AR (oculto en WebXR y Cámara+Sensores)
    const groundGeo = new THREE.PlaneGeometry(80, 80);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      color: '#5f7d52',
      roughness: 0.95,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.y = -0.005;
    this.simulatorEnvGroup.add(groundMesh);

    const grid = new THREE.GridHelper(60, 60, '#e2e8f0', '#94a3b8');
    grid.position.y = 0.002;
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.35;
    this.simulatorEnvGroup.add(grid);
    this.simulatorEnvGroup.visible = false;
    this.scene.add(this.simulatorEnvGroup);

    // 2. Retícula 3D en el suelo
    const retRingGeo = new THREE.RingGeometry(0.11, 0.16, 24);
    retRingGeo.rotateX(-Math.PI / 2);
    this.reticleRingMat = new THREE.MeshBasicMaterial({
      color: '#ef4444',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
    });
    const retRing = new THREE.Mesh(retRingGeo, this.reticleRingMat);

    const retDotGeo = new THREE.CircleGeometry(0.032, 12);
    retDotGeo.rotateX(-Math.PI / 2);
    this.reticleDotMat = new THREE.MeshBasicMaterial({
      color: '#ef4444',
      side: THREE.DoubleSide,
    });
    const retDot = new THREE.Mesh(retDotGeo, this.reticleDotMat);
    retDot.position.y = 0.003;

    this.reticleGroup.add(retRing, retDot);
    this.reticleGroup.position.set(0, 0.01, -2);
    this.scene.add(this.reticleGroup);

    // 3. Halo pulsante cian (< 1.5 m) y anillo verde neón (< 15 cm)
    const haloGeo = new THREE.RingGeometry(0.28, 0.35, 24);
    haloGeo.rotateX(-Math.PI / 2);
    this.activeHaloMat = new THREE.MeshBasicMaterial({
      color: '#22d3ee',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    this.activeHaloMesh = new THREE.Mesh(haloGeo, this.activeHaloMat);
    this.activeHaloMesh.visible = false;
    this.scene.add(this.activeHaloMesh);

    const atHoleGeo = new THREE.RingGeometry(0.19, 0.28, 24);
    atHoleGeo.rotateX(-Math.PI / 2);
    const atHoleMat = new THREE.MeshBasicMaterial({
      color: '#39ff14',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
    });
    this.activeAtHoleMesh = new THREE.Mesh(atHoleGeo, atHoleMat);
    this.activeAtHoleMesh.visible = false;
    this.scene.add(this.activeAtHoleMesh);

    this.scene.add(this.pendingP1Group);
    this.scene.add(this.layoutGroup);

    // Listeners directos táctil/mouse (NUNCA requestPointerLock) y teclado
    this.boundKeyDown = (e: KeyboardEvent) => {
      if (this.mode !== 'simulator') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      this.keysPressed.add(e.code);
    };
    this.boundKeyUp = (e: KeyboardEvent) => {
      this.keysPressed.delete(e.code);
    };
    this.boundPointerDown = (e: PointerEvent) => {
      if (this.mode !== 'simulator' && this.mode !== 'camera-sensors') return;
      this.isDragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
    };
    this.boundPointerMove = (e: PointerEvent) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      if (this.mode === 'simulator') {
        this.simYaw -= dx * 0.0045;
        this.simPitch = Math.max(-1.25, Math.min(0.65, this.simPitch - dy * 0.004));
      } else if (this.mode === 'camera-sensors') {
        this.manualSensorYaw -= dx * 0.0045;
        this.manualSensorPitch = Math.max(-1.1, Math.min(0.8, this.manualSensorPitch - dy * 0.004));
      }
    };
    this.boundPointerUp = () => {
      this.isDragging = false;
    };

    this.boundDeviceOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha === null && e.beta === null && e.gamma === null) return;
      const deg = Math.PI / 180;
      const alphaDeg = typeof e.alpha === 'number' && Number.isFinite(e.alpha) ? e.alpha : 0;
      const betaDeg = typeof e.beta === 'number' && Number.isFinite(e.beta) ? e.beta : 90;
      const gammaDeg = typeof e.gamma === 'number' && Number.isFinite(e.gamma) ? e.gamma : 0;
      const nextEuler = this.orientationFilter.update(
        alphaDeg * deg,
        betaDeg * deg,
        gammaDeg * deg,
      );
      if (
        Number.isFinite(nextEuler.alpha) &&
        Number.isFinite(nextEuler.beta) &&
        Number.isFinite(nextEuler.gamma)
      ) {
        this.deviceEuler = nextEuler;
        this.hasDeviceOrientation = true;
      }
    };

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    this.renderer.domElement.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointermove', this.boundPointerMove);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
  }

  private handleResize(): void {
    if (this.disposed || this.renderer.xr.isPresenting) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  /**
   * MODO 1: WebXR nativo (`immersive-ar`) con secuencia estricta anti-congelamiento Android:
   * makeXRCompatible -> requestSession (optionalFeatures) -> setReferenceSpaceType('local')
   * -> setSession -> hitTest (try/catch con respaldo 2m) -> setAnimationLoop.
   */
  public async startWebXrSession(
    domOverlayRoot: HTMLElement,
    onEnded?: () => void,
  ): Promise<void> {
    if (!navigator.xr) {
      throw new Error('NotSupportedError: navigator.xr no disponible en este navegador.');
    }

    // 1. makeXRCompatible explícito antes de solicitar sesión
    this.callbacks.onLog?.('makeXRCompatible');
    const gl = this.renderer.getContext() as WebGLRenderingContext & {
      makeXRCompatible?: () => Promise<void>;
    };
    if (typeof gl.makeXRCompatible === 'function') {
      await gl.makeXRCompatible();
    }

    // 2. requestSession con hit-test y dom-overlay en optionalFeatures (nunca requiredFeatures estrictos)
    this.callbacks.onLog?.('requestSession');
    const sessionInit: XRSessionInit & { domOverlay?: { root: HTMLElement } } = {
      optionalFeatures: ['hit-test', 'dom-overlay', 'local-floor'],
      domOverlay: { root: domOverlayRoot },
    };
    const session = await navigator.xr.requestSession('immersive-ar', sessionInit);

    this.mode = 'webxr';
    this.layoutGroup.visible = true;
    this.camera.fov = 68;
    this.camera.updateProjectionMatrix();
    this.xrSession = session;
    this.onSessionEndCb = onEnded ?? null;
    this.loggedFirstLoopFrame = false;

    // Fondo 100% transparente para mostrar la cámara real de Android
    this.simulatorEnvGroup.visible = false;
    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 0);

    // 3. ReferenceSpace 'local' (máxima compatibilidad en Android) + setSession
    this.callbacks.onLog?.('setSession');
    this.renderer.xr.setReferenceSpaceType('local');
    await this.renderer.xr.setSession(session);

    // 4. hit-test independiente en try/catch (si falla o no existe, respaldo a 2 m frente a cámara)
    this.callbacks.onLog?.('hitTest');
    try {
      this.xrRefSpace = await session.requestReferenceSpace('local');
      const viewerSpace = await session.requestReferenceSpace('viewer');
      if (session.requestHitTestSource) {
        this.xrHitTestSource =
          (await session.requestHitTestSource({ space: viewerSpace })) ?? null;
      }
      if (!this.xrHitTestSource) {
        this.callbacks.onLog?.('hitTest no disponible -> respaldo 2m frente a cámara');
      }
    } catch (htErr) {
      this.xrHitTestSource = null;
      const msg = htErr instanceof Error ? htErr.message : String(htErr);
      this.callbacks.onLog?.(`hitTest respaldo 2m (${msg})`);
    }

    session.addEventListener('end', () => {
      this.xrHitTestSource?.cancel?.();
      this.xrHitTestSource = null;
      this.xrRefSpace = null;
      this.xrSession = null;
      this.renderer.setAnimationLoop(null);
      this.callbacks.onLog?.('Sesión WebXR finalizada');
      this.onSessionEndCb?.();
    });

    // 5. EXCLUSIVAMENTE setAnimationLoop durante WebXR
    this.lastFrameTime = performance.now();
    this.fpsLastSample = performance.now();
    this.fpsFrames = 0;
    this.renderer.setAnimationLoop((time, xrFrame) => {
      this.renderFrame(time, xrFrame);
    });
  }

  /**
   * MODO 2: Cámara Live (<video> detrás) + Sensores de orientación (Giroscopio / Brújula).
   * Funciona en cualquier celular Android/iPhone sin ARCore ni WebXR.
   */
  public startCameraSensorsMode(initialStandPos: Vec3 = { x: 0, y: DEFAULT_CAMERA_HEIGHT_M, z: 0 }): void {
    this.mode = 'camera-sensors';
    this.loggedFirstLoopFrame = false;
    this.simulatorEnvGroup.visible = false;
    this.reticleGroup.visible = false;
    this.layoutGroup.visible = true;
    this.camera.fov = 68;
    this.camera.updateProjectionMatrix();
    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 0);

    this.orientationFilter.reset();
    this.sensorFloorY = initialStandPos.y - this.cameraHeightMeters;
    this.sensorPos.set(initialStandPos.x, initialStandPos.y, initialStandPos.z);
    if (this.sensorPosProvider) {
      const sampled = this.sensorPosProvider(performance.now());
      if (sampled && Number.isFinite(sampled.x) && Number.isFinite(sampled.z)) {
        if (typeof sampled.terrainY === 'number' && Number.isFinite(sampled.terrainY)) {
          this.sensorFloorY = sampled.terrainY;
        }
        this.sensorPos.set(sampled.x, this.sensorFloorY + this.cameraHeightMeters, sampled.z);
      }
    }
    this.camera.position.set(this.sensorPos.x, this.sensorPos.y, this.sensorPos.z);
    this.hasDeviceOrientation = false;
    // Por defecto mirando a lo largo de +X (eje P1 -> P2) cuando no hay giroscopio activo
    this.manualSensorYaw = -Math.PI / 2;
    this.manualSensorPitch = -0.15;
    this.lastCamForwardXZ = { x: 1, z: 0 };
    this.lastTelemetryEmit = 0;

    window.addEventListener('deviceorientation', this.boundDeviceOrientation, true);
    this.callbacks.onLog?.('Cámara PDR activa (Giroscopio + Podómetro)');

    this.lastFrameTime = performance.now();
    this.fpsLastSample = performance.now();
    this.fpsFrames = 0;
    this.renderer.setAnimationLoop((time, xrFrame) => {
      this.renderFrame(time, xrFrame);
    });
  }

  /**
   * MODO 2B: Cámara Live (<video> detrás) + Tracking Óptico 6DoF con Hojas ArUco (P1 / P2)
   * + respaldo de giroscopio relativo (`gyro-hold`) al perder temporalmente el marcador.
   */
  public startArucoOpticalMode(
    initialStandPos: Vec3 = { x: 0, y: DEFAULT_CAMERA_HEIGHT_M, z: 0 },
  ): void {
    this.mode = 'aruco-optical';
    this.loggedFirstLoopFrame = false;
    this.opticalLockState = 'searching';
    this.simulatorEnvGroup.visible = false;
    this.reticleGroup.visible = false;
    this.layoutGroup.visible = false;
    // FOV vertical 62° coherente con `estimateFocalLengthPx(..., 62)` en `arucoPoseEngine`
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 0);

    this.orientationFilter.reset();
    this.sensorFloorY = initialStandPos.y - this.cameraHeightMeters;
    this.sensorPos.set(initialStandPos.x, initialStandPos.y, initialStandPos.z);
    this.camera.position.set(this.sensorPos.x, this.sensorPos.y, this.sensorPos.z);
    this.hasDeviceOrientation = false;
    this.lastCamForwardXZ = { x: 1, z: 0 };
    this.lastTelemetryEmit = 0;

    window.addEventListener('deviceorientation', this.boundDeviceOrientation, true);
    this.callbacks.onLog?.('Cámara AR Óptica 6DoF (ArUco P1/P2) activa');

    this.lastFrameTime = performance.now();
    this.fpsLastSample = performance.now();
    this.fpsFrames = 0;
    this.renderer.setAnimationLoop((time, xrFrame) => {
      this.renderFrame(time, xrFrame);
    });
  }

  public setOpticalPoseProvider(
    provider: ((nowMs: number, gyroQuat: QuaternionLike | null) => ArOpticalPoseSample | null) | null,
  ): void {
    this.opticalPoseProvider = provider;
  }

  public setCameraHeightMeters(heightMeters: number): void {
    this.cameraHeightMeters = clampCameraHeightMeters(heightMeters);
    this.sensorPos.y = this.sensorFloorY + this.cameraHeightMeters;
    this.simPos.y = this.cameraHeightMeters;
  }

  public recenterFloorHeight(cameraHeightMeters: number, groundY = 0): void {
    this.cameraHeightMeters = clampCameraHeightMeters(cameraHeightMeters);
    this.sensorFloorY = groundY;
    this.sensorPos.y = groundY + this.cameraHeightMeters;
    this.simPos.y = groundY + this.cameraHeightMeters;
  }

  public setCameraSensorPosition(localX: number, localZ: number, terrainY = 0): void {
    const safeX = Number.isFinite(localX) ? localX : 0;
    const safeZ = Number.isFinite(localZ) ? localZ : 0;
    const safeTerrainY = Number.isFinite(terrainY) ? terrainY : this.sensorFloorY;
    this.sensorFloorY = safeTerrainY;
    this.sensorPos.set(safeX, safeTerrainY + this.cameraHeightMeters, safeZ);
    if (this.mode === 'camera-sensors') {
      this.camera.position.set(this.sensorPos.x, this.sensorPos.y, this.sensorPos.z);
      this.emitSensorTelemetryNow();
    }
  }

  public syncSensorPositionNow(nowMs = performance.now()): void {
    if (this.disposed || this.mode !== 'camera-sensors') return;
    if (this.sensorPosProvider) {
      const sampled = this.sensorPosProvider(nowMs);
      if (sampled && Number.isFinite(sampled.x) && Number.isFinite(sampled.z)) {
        if (typeof sampled.terrainY === 'number' && Number.isFinite(sampled.terrainY)) {
          this.sensorFloorY = sampled.terrainY;
        }
        this.sensorPos.set(sampled.x, this.sensorFloorY + this.cameraHeightMeters, sampled.z);
      }
    }
    this.camera.position.set(this.sensorPos.x, this.sensorPos.y, this.sensorPos.z);
    this.emitSensorTelemetryNow();
  }

  private emitSensorTelemetryNow(): void {
    if (this.disposed || this.mode !== 'camera-sensors') return;
    const camPos: Vec3 = { x: this.sensorPos.x, y: this.sensorPos.y, z: this.sensorPos.z };
    const fwd = this.getCameraForwardXZ();
    const camForwardXZ = { x: fwd.dirX, z: fwd.dirZ };
    const nearestGuide = this.sceneData.anchor
      ? findNearestPendingTarget(
          { x: camPos.x, y: 0, z: camPos.z },
          camForwardXZ,
          this.sceneData.targets,
          this.sceneData.statuses,
          this.sceneData.anchor,
          this.sceneData.followTerrainElevation,
          { filter: this.sceneData.filter, hideDone: this.sceneData.hideDone },
        )
      : null;

    this.lastTelemetryEmit = performance.now();
    this.callbacks.onTelemetry({
      reticleValid: false,
      reticleMode: 'none',
      reticlePos: { x: camPos.x, y: 0, z: camPos.z },
      cameraPos: camPos,
      pitchDeg: this.lastPitchDeg,
      headingDeg: this.lastHeadingDeg,
      trackingBackend: 'sensors-gps',
      trackingQuality: this.hasDeviceOrientation ? 'good' : 'limited',
      nearestGuide,
      fps: this.currentFps,
      sensorActive: this.hasDeviceOrientation,
    });
  }

  public stepCameraSensorPosition(dx: number, dz: number): void {
    this.sensorPos.x += dx;
    this.sensorPos.z += dz;
  }

  public setCameraSensorHeadingOffset(deg: number): void {
    this.sensorHeadingOffsetDeg = deg;
  }

  public setSensorPositionProvider(
    provider: ((nowMs: number) => { x: number; z: number; terrainY?: number } | null) | null,
  ): void {
    this.sensorPosProvider = provider;
  }

  /**
   * Vector horizontal normalizado `(dirX, dirZ)` hacia donde apunta la cámara 3D en el plano XZ.
   * Usa `camera.getWorldDirection` y si la cámara apunta casi vertical (`|y| > 0.85`, pitch > ~58°),
   * conserva el último rumbo horizontal válido para no desviar la caminata PDR al mirar al piso.
   */
  public getCameraForwardXZ(): { dirX: number; dirZ: number } {
    const forwardVec = this.forwardVecTmp;
    this.camera.getWorldDirection(forwardVec);
    const resolved = resolveHorizontalForwardDirection(forwardVec, {
      dirX: this.lastCamForwardXZ.x,
      dirZ: this.lastCamForwardXZ.z,
    });
    this.lastCamForwardXZ = { x: resolved.dirX, z: resolved.dirZ };
    return resolved;
  }

  /**
   * Rumbo horizontal actual de la cámara en radianes respecto al eje +X (`P1 -> P2`),
   * listo para `cos(rad)` en X y `sin(rad)` en Z del motor PDR.
   */
  public getCameraForwardHeadingRad(): number {
    const { dirX, dirZ } = this.getCameraForwardXZ();
    return Math.atan2(dirZ, dirX);
  }

  public getTrackingPose(): ArTrackingPose {
    const q = this.camera.quaternion;
    return {
      position: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      quaternion: { x: q.x, y: q.y, z: q.z, w: q.w },
      pitchDeg: this.lastPitchDeg,
      headingDeg: this.lastHeadingDeg,
      isWorldLocked:
        this.mode === 'webxr' ||
        this.mode === 'simulator' ||
        (this.mode === 'aruco-optical' && this.opticalLockState !== 'searching'),
      trackingQuality:
        this.mode === 'webxr'
          ? this.reticleMode === 'hit-test'
            ? 'good'
            : 'limited'
          : this.mode === 'aruco-optical'
            ? this.opticalLockState === 'optical-locked'
              ? 'good'
              : this.opticalLockState === 'gyro-hold'
                ? 'limited'
                : 'lost'
            : this.mode === 'camera-sensors'
              ? this.hasDeviceOrientation
                ? 'good'
                : 'limited'
              : 'good',
    };
  }

  /**
   * MODO 3: Simulador AR en 1ª persona (1.60 m) fluido en PC y celular (sin pointerLock).
   */
  public startSimulatorMode(): void {
    this.mode = 'simulator';
    this.loggedFirstLoopFrame = false;
    this.simulatorEnvGroup.visible = true;
    this.reticleGroup.visible = true;
    this.layoutGroup.visible = true;
    this.camera.fov = 68;
    this.camera.updateProjectionMatrix();
    this.scene.background = new THREE.Color('#d9e8dc');
    this.renderer.setClearColor('#d9e8dc', 1);
    this.simPos.set(-1.5, 1.6, 2.0);
    this.simYaw = -Math.PI * 0.44;
    this.simPitch = -0.38;
    this.lastFrameTime = performance.now();
    this.fpsLastSample = performance.now();
    this.fpsFrames = 0;

    this.callbacks.onLog?.('Simulador AR iniciado');
    this.renderer.setAnimationLoop((time, xrFrame) => {
      this.renderFrame(time, xrFrame);
    });
  }

  public setSimulatorPadInput(forward: number, strafe: number): void {
    this.padInput.forward = forward;
    this.padInput.strafe = strafe;
  }

  public simulatorStepForward(meters = 4.5): void {
    if (this.mode !== 'simulator') return;
    const fx = -Math.sin(this.simYaw);
    const fz = -Math.cos(this.simYaw);
    this.simPos.x += fx * meters;
    this.simPos.z += fz * meters;
  }

  public updateSceneData(next: ArSceneData): void {
    this.sceneData = next;
    this.rebuildPendingP1Marker();
    this.rebuildAnchoredLayout();
  }

  public getCurrentReticle(): { valid: boolean; pos: Vec3; mode: ArFrameTelemetry['reticleMode'] } {
    return { valid: this.reticleValid, pos: { ...this.reticlePos }, mode: this.reticleMode };
  }

  private rebuildPendingP1Marker(): void {
    disposeObjectTree(this.pendingP1Group);
    this.pendingP1Group.clear();

    const p1 = this.sceneData.pendingP1Pos;
    if (!p1 || this.sceneData.anchor) return;

    const pinGeo = new THREE.ConeGeometry(0.11, 0.36, 12);
    const pinMat = new THREE.MeshStandardMaterial({ color: '#0f766e', emissive: '#065f46' });
    const pin = new THREE.Mesh(pinGeo, pinMat);
    pin.position.set(p1.x, p1.y + 0.18, p1.z);
    pin.rotation.x = Math.PI;
    this.pendingP1Group.add(pin);

    const ringGeo = new THREE.RingGeometry(0.16, 0.24, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: '#14b8a6', side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(p1.x, p1.y + 0.015, p1.z);
    this.pendingP1Group.add(ring);

    const lbl = createFloatingLabelSprite('P1 · Origen', 'rgba(15, 118, 110, 0.92)');
    lbl.position.set(p1.x, p1.y + 0.55, p1.z);
    this.pendingP1Group.add(lbl);
  }

  private rebuildAnchoredLayout(): void {
    disposeObjectTree(this.layoutGroup);
    this.layoutGroup.clear();

    const {
      anchor,
      targets,
      perimeter,
      wires,
      statuses,
      filter,
      hideDone,
      showGhostStructure,
      followTerrainElevation,
    } = this.sceneData;

    if (!anchor) return;

    // 1. Perímetro del lote en el piso
    if (perimeter.length >= 3) {
      const perimVerts: number[] = [];
      for (let i = 0; i < perimeter.length; i++) {
        const a = perimeter[i];
        const b = perimeter[(i + 1) % perimeter.length];
        const wa = localToArWorld(a.localX, a.localZ, 0.02, anchor, followTerrainElevation, a.terrainY);
        const wb = localToArWorld(b.localX, b.localZ, 0.02, anchor, followTerrainElevation, b.terrainY);
        perimVerts.push(wa.x, wa.y, wa.z, wb.x, wb.y, wb.z);
      }
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.Float32BufferAttribute(perimVerts, 3));
      const pMat = new THREE.LineBasicMaterial({ color: '#10b981', transparent: true, opacity: 0.9 });
      this.layoutGroup.add(new THREE.LineSegments(pGeo, pMat));
    }

    // 2. Aros ligeros de replanteo en el piso (bajos polígonos para 60 FPS en móvil)
    const plantRingGeo = new THREE.RingGeometry(0.18, 0.25, 18);
    plantRingGeo.rotateX(-Math.PI / 2);
    const plantDotGeo = new THREE.CircleGeometry(0.055, 10);
    plantDotGeo.rotateX(-Math.PI / 2);

    const postSquareGeo = new THREE.RingGeometry(0.125, 0.18, 4);
    postSquareGeo.rotateX(-Math.PI / 2);
    postSquareGeo.rotateY(Math.PI / 4);

    const ghostPostGeo = new THREE.CylinderGeometry(0.055, 0.065, 1.0, 7);

    const visibleTargets = targets.filter((t) => {
      if (filter === 'posts' && t.kind !== 'post') return false;
      if (filter === 'plants' && t.kind !== 'plant') return false;
      const st = statuses[t.id] ?? 'pending';
      if (hideDone && st === 'done') return false;
      return true;
    });

    const showAllLabels = visibleTargets.length <= 100;
    const crossVerts: number[] = [];

    for (let i = 0; i < visibleTargets.length; i++) {
      const t = visibleTargets[i];
      const st = statuses[t.id] ?? 'pending';
      const w = localToArWorld(t.localX, t.localZ, 0, anchor, followTerrainElevation, t.terrainY);

      const isPlant = t.kind === 'plant';
      let colorHex: string;
      let opacity = 0.92;
      if (st === 'done') {
        colorHex = isPlant ? '#4b7b5b' : '#64748b';
        opacity = 0.42;
      } else if (st === 'marked') {
        colorHex = '#facc15';
        opacity = 0.9;
      } else {
        colorHex = isPlant ? '#10b981' : '#f97316';
      }

      if (isPlant) {
        const ringMat = new THREE.MeshBasicMaterial({
          color: colorHex,
          side: THREE.DoubleSide,
          transparent: true,
          opacity,
        });
        const ring = new THREE.Mesh(plantRingGeo.clone(), ringMat);
        ring.position.set(w.x, w.y + 0.016, w.z);
        this.layoutGroup.add(ring);

        const dotMat = new THREE.MeshBasicMaterial({
          color: st === 'done' ? '#22c55e' : '#ffffff',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: st === 'done' ? 0.55 : 0.95,
        });
        const dot = new THREE.Mesh(plantDotGeo.clone(), dotMat);
        dot.position.set(w.x, w.y + 0.02, w.z);
        this.layoutGroup.add(dot);
      } else {
        const sqMat = new THREE.MeshBasicMaterial({
          color: colorHex,
          side: THREE.DoubleSide,
          transparent: true,
          opacity,
        });
        const sq = new THREE.Mesh(postSquareGeo.clone(), sqMat);
        sq.position.set(w.x, w.y + 0.016, w.z);
        this.layoutGroup.add(sq);

        const c = 0.1;
        crossVerts.push(
          w.x - c, w.y + 0.022, w.z, w.x + c, w.y + 0.022, w.z,
          w.x, w.y + 0.022, w.z - c, w.x, w.y + 0.022, w.z + c,
        );

        if (showGhostStructure) {
          const postH = Math.max(1.8, t.height || 2.1);
          const ghostMat = new THREE.MeshStandardMaterial({
            color: st === 'done' ? '#16a34a' : '#b45309',
            transparent: true,
            opacity: st === 'done' ? 0.25 : 0.44,
            roughness: 0.75,
          });
          const postMesh = new THREE.Mesh(ghostPostGeo.clone(), ghostMat);
          postMesh.scale.set(1, postH, 1);
          postMesh.position.set(w.x, w.y + postH * 0.5, w.z);
          this.layoutGroup.add(postMesh);
        }
      }

      if (showAllLabels || i % 2 === 0) {
        const labelPrefix = st === 'done' ? '✓ ' : st === 'marked' ? '• ' : '';
        const bg =
          st === 'done'
            ? 'rgba(51, 65, 85, 0.72)'
            : st === 'marked'
              ? 'rgba(161, 98, 7, 0.9)'
              : isPlant
                ? 'rgba(4, 120, 87, 0.9)'
                : 'rgba(194, 65, 12, 0.92)';
        const sprite = createFloatingLabelSprite(`${labelPrefix}${t.id}`, bg);
        sprite.position.set(w.x, w.y + 0.45, w.z);
        this.layoutGroup.add(sprite);
      }
    }

    plantRingGeo.dispose();
    plantDotGeo.dispose();
    postSquareGeo.dispose();
    ghostPostGeo.dispose();

    if (crossVerts.length > 0) {
      const cGeo = new THREE.BufferGeometry();
      cGeo.setAttribute('position', new THREE.Float32BufferAttribute(crossVerts, 3));
      const cMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 });
      this.layoutGroup.add(new THREE.LineSegments(cGeo, cMat));
    }

    // 3. Cableado fantasma superior (emparrado en el aire)
    if (showGhostStructure && wires.length > 0) {
      const primVerts: number[] = [];
      const secVerts: number[] = [];
      for (const seg of wires) {
        const wa = localToArWorld(
          seg.fromX,
          seg.fromZ,
          seg.fromRoofH,
          anchor,
          followTerrainElevation,
          seg.fromTerrainY,
        );
        const wb = localToArWorld(
          seg.toX,
          seg.toZ,
          seg.toRoofH,
          anchor,
          followTerrainElevation,
          seg.toTerrainY,
        );
        if (seg.isPrimary) {
          primVerts.push(wa.x, wa.y, wa.z, wb.x, wb.y, wb.z);
        } else {
          secVerts.push(wa.x, wa.y, wa.z, wb.x, wb.y, wb.z);
        }
      }

      if (primVerts.length > 0) {
        const g1 = new THREE.BufferGeometry();
        g1.setAttribute('position', new THREE.Float32BufferAttribute(primVerts, 3));
        const m1 = new THREE.LineBasicMaterial({ color: '#fef08a', transparent: true, opacity: 0.72 });
        this.layoutGroup.add(new THREE.LineSegments(g1, m1));
      }
      if (secVerts.length > 0) {
        const g2 = new THREE.BufferGeometry();
        g2.setAttribute('position', new THREE.Float32BufferAttribute(secVerts, 3));
        const m2 = new THREE.LineBasicMaterial({ color: '#cbd5e1', transparent: true, opacity: 0.36 });
        this.layoutGroup.add(new THREE.LineSegments(g2, m2));
      }
    }
  }

  private renderFrame(time: number, xrFrame?: XRFrame): void {
    if (this.disposed) return;

    // Cálculo real de FPS cada 500 ms
    this.fpsFrames++;
    if (time - this.fpsLastSample >= 500) {
      this.currentFps = Math.round((this.fpsFrames * 1000) / Math.max(1, time - this.fpsLastSample));
      this.fpsFrames = 0;
      this.fpsLastSample = time;
    }

    if (!this.loggedFirstLoopFrame) {
      this.loggedFirstLoopFrame = true;
      this.callbacks.onLog?.('Loop activo');
    }

    const dt = Math.min(0.1, Math.max(0, (time - this.lastFrameTime) / 1000));
    this.lastFrameTime = time;

    let camPos: Vec3 = { x: 0, y: this.cameraHeightMeters, z: 0 };
    let camForwardXZ = { x: 0, z: -1 };
    let lookDirY = 0;

    if (this.mode === 'webxr') {
      const xrCam = this.renderer.xr.getCamera();
      const wp = new THREE.Vector3();
      const wd = new THREE.Vector3();
      xrCam.getWorldPosition(wp);
      xrCam.getWorldDirection(wd);
      camPos = { x: wp.x, y: wp.y, z: wp.z };
      lookDirY = wd.y;
      const horizLen = Math.hypot(wd.x, wd.z) || 1;
      camForwardXZ = { x: wd.x / horizLen, z: wd.z / horizLen };

      let hitFound = false;
      if (xrFrame && this.xrRefSpace && this.xrHitTestSource) {
        try {
          const hitResults = xrFrame.getHitTestResults(this.xrHitTestSource);
          if (hitResults.length > 0) {
            const pose = hitResults[0].getPose(this.xrRefSpace);
            if (pose) {
              hitFound = true;
              this.reticleValid = true;
              this.reticleMode = 'hit-test';
              this.reticlePos = {
                x: pose.transform.position.x,
                y: pose.transform.position.y,
                z: pose.transform.position.z,
              };
              this.reticleGroup.visible = true;
              this.reticleGroup.position.set(
                this.reticlePos.x,
                this.reticlePos.y + 0.008,
                this.reticlePos.z,
              );
              this.reticleRingMat.color.set('#22c55e');
              this.reticleDotMat.color.set('#22c55e');
            }
          }
        } catch {
          hitFound = false;
        }
      }

      // Respaldo infalible si hit-test no detecta superficie o no está soportado:
      // proyecta la retícula a 2.0 m frente a la cámara a nivel estimado de piso
      if (!hitFound) {
        const floorY =
          this.sceneData.anchor?.origin.y ??
          this.sceneData.pendingP1Pos?.y ??
          camPos.y - this.cameraHeightMeters;
        this.reticleValid = true;
        this.reticleMode = 'fallback-2m';
        this.reticlePos = {
          x: camPos.x + camForwardXZ.x * 2.0,
          y: floorY,
          z: camPos.z + camForwardXZ.z * 2.0,
        };
        this.reticleGroup.visible = true;
        this.reticleGroup.position.set(
          this.reticlePos.x,
          this.reticlePos.y + 0.01,
          this.reticlePos.z,
        );
        // Ámbar luminoso indicando respaldo 2m (permite fijar P1/P2 sin bloquearse)
        this.reticleRingMat.color.set('#facc15');
        this.reticleDotMat.color.set('#facc15');
      }
    } else if (this.mode === 'camera-sensors') {
      // Anclaje real de cámara en coordenadas del lote (PDR interpolado a 60 FPS)
      if (this.sensorPosProvider) {
        const sampled = this.sensorPosProvider(performance.now());
        if (sampled && Number.isFinite(sampled.x) && Number.isFinite(sampled.z)) {
          if (typeof sampled.terrainY === 'number' && Number.isFinite(sampled.terrainY)) {
            this.sensorFloorY = sampled.terrainY;
          }
          this.sensorPos.set(sampled.x, this.sensorFloorY + this.cameraHeightMeters, sampled.z);
        }
      }
      // Aplicar explícitamente la posición fresca del PDR a la cámara 3D en cada frame
      this.camera.position.set(this.sensorPos.x, this.sensorPos.y, this.sensorPos.z);

      if (this.hasDeviceOrientation) {
        // Conversión estándar Z-X'-Y'' de DeviceOrientationEvent a cuaternión de cámara Three.js
        const screenAngleDeg =
          typeof screen !== 'undefined' && screen.orientation
            ? screen.orientation.angle
            : typeof window.orientation === 'number'
              ? window.orientation
              : 0;
        const orientRad = -(screenAngleDeg * Math.PI) / 180;

        EULER_TMP.set(this.deviceEuler.beta, this.deviceEuler.alpha, -this.deviceEuler.gamma, 'YXZ');
        this.camera.quaternion.setFromEuler(EULER_TMP);
        this.camera.quaternion.multiply(Q_SCREEN_ADJUST);
        Q_ORIENT_TMP.setFromAxisAngle(ZEE_AXIS, orientRad);
        this.camera.quaternion.multiply(Q_ORIENT_TMP);

        // Aplicar ajuste fino de orientación Norte / P1→P2 (slider)
        Q_HEADING_TMP.setFromAxisAngle(UP_AXIS, (this.sensorHeadingOffsetDeg * Math.PI) / 180);
        this.camera.quaternion.premultiply(Q_HEADING_TMP);
      } else {
        // Fallback táctil/mouse suave si el dispositivo no emite DeviceOrientationEvent
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.y =
          this.manualSensorYaw + (this.sensorHeadingOffsetDeg * Math.PI) / 180;
        this.camera.rotation.x = this.manualSensorPitch;
      }

      const wd = this.forwardVecTmp;
      this.camera.getWorldDirection(wd);
      lookDirY = wd.y;
      camPos = { x: this.sensorPos.x, y: this.sensorPos.y, z: this.sensorPos.z };
      const resolvedFwd = resolveHorizontalForwardDirection(wd, {
        dirX: this.lastCamForwardXZ.x,
        dirZ: this.lastCamForwardXZ.z,
      });
      camForwardXZ = { x: resolvedFwd.dirX, z: resolvedFwd.dirZ };
      this.lastCamForwardXZ = camForwardXZ;

      this.reticleValid = false;
      this.reticleMode = 'none';
      this.reticlePos = { x: camPos.x, y: 0, z: camPos.z };
    } else if (this.mode === 'aruco-optical') {
      // Construir cuaternión de giroscopio actual (para fusión `gyro-hold` cuando el marcador sale de cuadro)
      let gyroQuat: QuaternionLike | null = null;
      if (this.hasDeviceOrientation) {
        const screenAngleDeg =
          typeof screen !== 'undefined' && screen.orientation
            ? screen.orientation.angle
            : typeof window.orientation === 'number'
              ? window.orientation
              : 0;
        const orientRad = -(screenAngleDeg * Math.PI) / 180;
        EULER_TMP.set(this.deviceEuler.beta, this.deviceEuler.alpha, -this.deviceEuler.gamma, 'YXZ');
        Q_HEADING_TMP.setFromEuler(EULER_TMP);
        Q_HEADING_TMP.multiply(Q_SCREEN_ADJUST);
        Q_ORIENT_TMP.setFromAxisAngle(ZEE_AXIS, orientRad);
        Q_HEADING_TMP.multiply(Q_ORIENT_TMP);
        gyroQuat = {
          x: Q_HEADING_TMP.x,
          y: Q_HEADING_TMP.y,
          z: Q_HEADING_TMP.z,
          w: Q_HEADING_TMP.w,
        };
      }

      const optical = this.opticalPoseProvider
        ? this.opticalPoseProvider(performance.now(), gyroQuat)
        : null;

      if (optical && optical.locked) {
        this.opticalLockState = optical.state;
        this.layoutGroup.visible = true;
        this.sensorPos.set(optical.position.x, optical.position.y, optical.position.z);
        this.camera.position.set(optical.position.x, optical.position.y, optical.position.z);
        this.camera.quaternion.set(
          optical.quaternion.x,
          optical.quaternion.y,
          optical.quaternion.z,
          optical.quaternion.w,
        );
      } else {
        this.opticalLockState = 'searching';
        this.layoutGroup.visible = false;
        this.camera.position.set(this.sensorPos.x, this.sensorPos.y, this.sensorPos.z);
        if (gyroQuat) {
          this.camera.quaternion.set(gyroQuat.x, gyroQuat.y, gyroQuat.z, gyroQuat.w);
        }
      }

      const wd = this.forwardVecTmp;
      this.camera.getWorldDirection(wd);
      lookDirY = wd.y;
      camPos = { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z };
      const resolvedFwd = resolveHorizontalForwardDirection(wd, {
        dirX: this.lastCamForwardXZ.x,
        dirZ: this.lastCamForwardXZ.z,
      });
      camForwardXZ = { x: resolvedFwd.dirX, z: resolvedFwd.dirZ };
      this.lastCamForwardXZ = camForwardXZ;

      this.reticleValid = false;
      this.reticleMode = 'none';
      this.reticlePos = { x: camPos.x, y: 0, z: camPos.z };
    } else {
      // MODO 3: Simulador AR en 1ª persona (1.60 m)
      const speed = 3.2;
      let moveFwd = this.padInput.forward;
      let moveRight = this.padInput.strafe;
      if (this.keysPressed.has('KeyW') || this.keysPressed.has('ArrowUp')) moveFwd += 1;
      if (this.keysPressed.has('KeyS') || this.keysPressed.has('ArrowDown')) moveFwd -= 1;
      if (this.keysPressed.has('KeyD') || this.keysPressed.has('ArrowRight')) moveRight += 1;
      if (this.keysPressed.has('KeyA') || this.keysPressed.has('ArrowLeft')) moveRight -= 1;

      const fx = -Math.sin(this.simYaw);
      const fz = -Math.cos(this.simYaw);
      const rx = Math.cos(this.simYaw);
      const rz = -Math.sin(this.simYaw);

      this.simPos.x += (fx * moveFwd + rx * moveRight) * speed * dt;
      this.simPos.z += (fz * moveFwd + rz * moveRight) * speed * dt;

      this.camera.position.copy(this.simPos);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.y = this.simYaw;
      this.camera.rotation.x = this.simPitch;

      camPos = { x: this.simPos.x, y: this.simPos.y, z: this.simPos.z };
      camForwardXZ = { x: fx, z: fz };

      const rayDir = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
      lookDirY = rayDir.y;
      if (rayDir.y < -0.04) {
        const tHit = Math.min(24, -this.simPos.y / rayDir.y);
        this.reticlePos = {
          x: this.simPos.x + rayDir.x * tHit,
          y: 0,
          z: this.simPos.z + rayDir.z * tHit,
        };
        this.reticleValid = true;
        this.reticleMode = 'simulator';
        this.reticleGroup.visible = true;
        this.reticleGroup.position.set(this.reticlePos.x, 0.012, this.reticlePos.z);
        this.reticleRingMat.color.set('#22c55e');
        this.reticleDotMat.color.set('#22c55e');
      } else {
        this.reticleValid = false;
        this.reticleMode = 'none';
        this.reticleRingMat.color.set('#ef4444');
        this.reticleDotMat.color.set('#ef4444');
      }
    }

    // Calcular objetivo más cercano y animar halo (< 1.5 m) / anillo verde neón (< 15 cm)
    let nearestGuide: NearestTargetGuide | null = null;
    if (this.sceneData.anchor) {
      const refPos =
        this.mode === 'camera-sensors' || this.mode === 'aruco-optical'
          ? { x: camPos.x, y: 0, z: camPos.z }
          : this.reticleValid
            ? this.reticlePos
            : camPos;
      nearestGuide = findNearestPendingTarget(
        refPos,
        camForwardXZ,
        this.sceneData.targets,
        this.sceneData.statuses,
        this.sceneData.anchor,
        this.sceneData.followTerrainElevation,
        { filter: this.sceneData.filter, hideDone: this.sceneData.hideDone },
      );

      if (nearestGuide && nearestGuide.distMeters < NEAR_TARGET_HALO_M) {
        const pulse = 1 + Math.sin(time * 0.008) * 0.14;
        this.activeHaloMesh.visible = true;
        this.activeHaloMesh.position.set(
          nearestGuide.worldPos.x,
          nearestGuide.worldPos.y + 0.025,
          nearestGuide.worldPos.z,
        );
        this.activeHaloMesh.scale.set(pulse, 1, pulse);
        this.activeHaloMat.color.set(nearestGuide.isAtHole ? '#39ff14' : '#22d3ee');

        this.activeAtHoleMesh.visible = nearestGuide.isAtHole;
        if (nearestGuide.isAtHole) {
          this.activeAtHoleMesh.position.set(
            nearestGuide.worldPos.x,
            nearestGuide.worldPos.y + 0.028,
            nearestGuide.worldPos.z,
          );
        }
      } else {
        this.activeHaloMesh.visible = false;
        this.activeAtHoleMesh.visible = false;
      }
    } else {
      this.activeHaloMesh.visible = false;
      this.activeAtHoleMesh.visible = false;
    }

    this.renderer.render(this.scene, this.camera);

    // Calcular pitch (grados, + arriba / - abajo) y rumbo [0..360) para clinómetro en vivo
    const clampedSin = Math.max(-1, Math.min(1, lookDirY));
    this.lastPitchDeg = Number(
      Math.max(-75, Math.min(75, (Math.asin(clampedSin) * 180) / Math.PI)).toFixed(1),
    );
    this.lastHeadingDeg = Number(
      (((Math.atan2(camForwardXZ.x, -camForwardXZ.z) * 180) / Math.PI + 360) % 360).toFixed(1),
    );

    // Emitir telemetría al HUD a ~10 Hz
    if (time - this.lastTelemetryEmit >= 100) {
      this.lastTelemetryEmit = time;
      const trackingBackend: ArTrackingBackend =
        this.mode === 'webxr'
          ? 'webxr'
          : this.mode === 'aruco-optical'
            ? 'aruco-optical'
            : this.mode === 'camera-sensors'
              ? 'sensors-gps'
              : 'simulator';
      const trackingQuality: ArTrackingQuality =
        this.mode === 'webxr'
          ? this.reticleMode === 'hit-test'
            ? 'good'
            : 'limited'
          : this.mode === 'aruco-optical'
            ? this.opticalLockState === 'optical-locked'
              ? 'good'
              : this.opticalLockState === 'gyro-hold'
                ? 'limited'
                : 'lost'
            : this.mode === 'camera-sensors'
              ? this.hasDeviceOrientation
                ? 'good'
                : 'limited'
              : 'good';

      this.callbacks.onTelemetry({
        reticleValid: this.reticleValid,
        reticleMode: this.reticleMode,
        reticlePos: { ...this.reticlePos },
        cameraPos: camPos,
        pitchDeg: this.lastPitchDeg,
        headingDeg: this.lastHeadingDeg,
        trackingBackend,
        trackingQuality,
        nearestGuide,
        fps: this.currentFps,
        sensorActive: this.hasDeviceOrientation,
      });
    }
  }

  public async stopSession(): Promise<void> {
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('deviceorientation', this.boundDeviceOrientation, true);
    if (this.xrSession) {
      try {
        await this.xrSession.end();
      } catch {
        // Sesión ya finalizada
      }
      this.xrSession = null;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.renderer.setAnimationLoop(null);
    window.removeEventListener('deviceorientation', this.boundDeviceOrientation, true);
    if (this.xrSession) {
      void this.xrSession.end().catch(() => {});
      this.xrSession = null;
    }
    this.xrHitTestSource?.cancel?.();
    this.xrHitTestSource = null;

    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    this.renderer.domElement.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);

    disposeObjectTree(this.scene);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
