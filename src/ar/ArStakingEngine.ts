/**
 * Motor nativo WebXR de Three.js + Modo Simulador AR en 1ª persona (1.60 m).
 * NO usa @react-three/xr; opera directamente sobre THREE.WebGLRenderer.xr,
 * navigator.xr ('immersive-ar', 'hit-test', 'dom-overlay') y limpia todos los recursos WebGL al salir.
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

export type ArEngineMode = 'webxr' | 'simulator';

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
  reticlePos: Vec3;
  cameraPos: Vec3;
  nearestGuide: NearestTargetGuide | null;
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

export class ArStakingEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private mode: ArEngineMode = 'simulator';
  private disposed = false;

  // Grupos principales de escena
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

  // Estado Simulador AR (1ª persona a 1.60 m)
  private simPos = new THREE.Vector3(-1.2, 1.6, 2.2);
  private simYaw = -Math.PI * 0.42; // Mirando ligeramente hacia +X/+Z
  private simPitch = -0.34;
  private keysPressed = new Set<string>();
  private padInput = { forward: 0, strafe: 0 };
  private isDragging = false;
  private lastPointer = { x: 0, y: 0 };
  private lastFrameTime = performance.now();

  // Retícula y telemetría
  private reticleValid = false;
  private reticlePos: Vec3 = { x: 0, y: 0, z: 0 };
  private lastTelemetryEmit = 0;
  private onTelemetry: (t: ArFrameTelemetry) => void;

  // Datos actuales del lote
  private sceneData: ArSceneData = {
    targets: [],
    perimeter: [],
    wires: [],
    statuses: {},
    filter: 'all',
    hideDone: false,
    showGhostStructure: true,
    followTerrainElevation: false,
    anchor: null,
    pendingP1Pos: null,
  };

  private resizeObserver: ResizeObserver;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: () => void;

  constructor(container: HTMLElement, onTelemetry: (t: ArFrameTelemetry) => void) {
    this.container = container;
    this.onTelemetry = onTelemetry;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(
      Math.max(1, container.clientWidth),
      Math.max(1, container.clientHeight),
    );
    this.renderer.xr.enabled = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      68,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.05,
      120,
    );

    // Iluminación limpia para postes fantasma y entorno simulador
    const hemi = new THREE.HemisphereLight('#ffffff', '#6b7b63', 1.1);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight('#fff8eb', 0.9);
    dir.position.set(12, 22, 10);
    this.scene.add(dir);

    // 1. Entorno del Simulador AR (terreno de prueba con cuadrícula 1 m)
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
    this.scene.add(this.simulatorEnvGroup);

    // 2. Retícula 3D en el suelo (rojo buscando superficie -> verde brillante cuando estable)
    const retRingGeo = new THREE.RingGeometry(0.11, 0.16, 32);
    retRingGeo.rotateX(-Math.PI / 2);
    this.reticleRingMat = new THREE.MeshBasicMaterial({
      color: '#ef4444',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
    });
    const retRing = new THREE.Mesh(retRingGeo, this.reticleRingMat);

    const retDotGeo = new THREE.CircleGeometry(0.032, 16);
    retDotGeo.rotateX(-Math.PI / 2);
    this.reticleDotMat = new THREE.MeshBasicMaterial({
      color: '#ef4444',
      side: THREE.DoubleSide,
    });
    const retDot = new THREE.Mesh(retDotGeo, this.reticleDotMat);
    retDot.position.y = 0.003;

    this.reticleGroup.add(retRing, retDot);
    this.reticleGroup.position.set(0, 0.01, 0);
    this.scene.add(this.reticleGroup);

    // 3. Halo pulsante cian/blanco para el punto más cercano (< 1.5 m) y anillo verde neón (< 15 cm)
    const haloGeo = new THREE.RingGeometry(0.28, 0.35, 36);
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

    const atHoleGeo = new THREE.RingGeometry(0.19, 0.28, 36);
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

    // Listeners para Modo Simulador (teclado WASD/Flechas y arrastre de cámara)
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
      if (this.mode !== 'simulator') return;
      this.isDragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
    };
    this.boundPointerMove = (e: PointerEvent) => {
      if (this.mode !== 'simulator' || !this.isDragging) return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.simYaw -= dx * 0.0045;
      this.simPitch = Math.max(-1.25, Math.min(0.65, this.simPitch - dy * 0.004));
    };
    this.boundPointerUp = () => {
      this.isDragging = false;
    };

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    this.renderer.domElement.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointermove', this.boundPointerMove);
    window.addEventListener('pointerup', this.boundPointerUp);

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
   * Inicia Modo Simulador AR (1ª persona a 1.60 m en PC o dispositivos sin ARCore).
   */
  public startSimulatorMode(): void {
    this.mode = 'simulator';
    this.simulatorEnvGroup.visible = true;
    this.scene.background = new THREE.Color('#d9e8dc');
    this.renderer.setClearColor('#d9e8dc', 1);
    this.simPos.set(-1.5, 1.6, 2.0);
    this.simYaw = -Math.PI * 0.44;
    this.simPitch = -0.38;
    this.lastFrameTime = performance.now();

    this.renderer.setAnimationLoop((time, xrFrame) => {
      this.renderFrame(time, xrFrame);
    });
  }

  /**
   * Inicia sesión real WebXR `immersive-ar` con `hit-test` y `dom-overlay`.
   */
  public async startWebXrSession(
    domOverlayRoot: HTMLElement,
    onEnded?: () => void,
  ): Promise<void> {
    if (!navigator.xr) {
      throw new Error('Este navegador no expone navigator.xr (WebXR).');
    }
    const supported = await navigator.xr.isSessionSupported('immersive-ar');
    if (!supported) {
      throw new Error('Este dispositivo no soporta sesiones WebXR immersive-ar.');
    }

    const sessionInit: XRSessionInit & { domOverlay?: { root: HTMLElement } } = {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'local-floor'],
      domOverlay: { root: domOverlayRoot },
    };

    const session = await navigator.xr.requestSession('immersive-ar', sessionInit);
    this.mode = 'webxr';
    this.xrSession = session;
    this.onSessionEndCb = onEnded ?? null;

    // Fondo 100% transparente para ver la cámara real debajo
    this.simulatorEnvGroup.visible = false;
    this.scene.background = null;
    this.renderer.setClearAlpha(0);

    await this.renderer.xr.setSession(session);

    try {
      this.xrRefSpace = await session.requestReferenceSpace('local-floor');
    } catch {
      this.xrRefSpace = await session.requestReferenceSpace('local');
    }

    const viewerSpace = await session.requestReferenceSpace('viewer');
    if (session.requestHitTestSource) {
      this.xrHitTestSource = (await session.requestHitTestSource({ space: viewerSpace })) ?? null;
    }

    session.addEventListener('end', () => {
      this.xrHitTestSource?.cancel?.();
      this.xrHitTestSource = null;
      this.xrRefSpace = null;
      this.xrSession = null;
      this.onSessionEndCb?.();
    });

    this.renderer.setAnimationLoop((time, xrFrame) => {
      this.renderFrame(time, xrFrame);
    });
  }

  public setSimulatorPadInput(forward: number, strafe: number): void {
    this.padInput.forward = forward;
    this.padInput.strafe = strafe;
  }

  /**
   * En el simulador, permite avanzar suavemente 4.5 m a lo largo de la dirección de la cámara
   * (atajo ergonómico para probar calibración P1 -> P2 en 1 clic si se desea).
   */
  public simulatorStepForward(meters = 4.5): void {
    if (this.mode !== 'simulator') return;
    const fx = -Math.sin(this.simYaw);
    const fz = -Math.cos(this.simYaw);
    this.simPos.x += fx * meters;
    this.simPos.z += fz * meters;
  }

  /**
   * Actualiza los datos de replanteo y reconstruye los aros, etiquetas y estructura fantasma 3D.
   */
  public updateSceneData(next: ArSceneData): void {
    this.sceneData = next;
    this.rebuildPendingP1Marker();
    this.rebuildAnchoredLayout();
  }

  public getCurrentReticle(): { valid: boolean; pos: Vec3 } {
    return { valid: this.reticleValid, pos: { ...this.reticlePos } };
  }

  private rebuildPendingP1Marker(): void {
    disposeObjectTree(this.pendingP1Group);
    this.pendingP1Group.clear();

    const p1 = this.sceneData.pendingP1Pos;
    if (!p1 || this.sceneData.anchor) return;

    const pinGeo = new THREE.ConeGeometry(0.11, 0.36, 16);
    const pinMat = new THREE.MeshStandardMaterial({ color: '#0f766e', emissive: '#065f46' });
    const pin = new THREE.Mesh(pinGeo, pinMat);
    pin.position.set(p1.x, p1.y + 0.18, p1.z);
    pin.rotation.x = Math.PI;
    this.pendingP1Group.add(pin);

    const ringGeo = new THREE.RingGeometry(0.16, 0.24, 28);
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

    // 2. Aros de replanteo en el piso (plantas y postes a escala 1:1)
    const plantRingGeo = new THREE.RingGeometry(0.18, 0.25, 28);
    plantRingGeo.rotateX(-Math.PI / 2);
    const plantDotGeo = new THREE.CircleGeometry(0.055, 16);
    plantDotGeo.rotateX(-Math.PI / 2);

    const postSquareGeo = new THREE.RingGeometry(0.125, 0.18, 4);
    postSquareGeo.rotateX(-Math.PI / 2);
    postSquareGeo.rotateY(Math.PI / 4);

    const ghostPostGeo = new THREE.CylinderGeometry(0.055, 0.065, 1.0, 10);

    const visibleTargets = targets.filter((t) => {
      if (filter === 'posts' && t.kind !== 'post') return false;
      if (filter === 'plants' && t.kind !== 'plant') return false;
      const st = statuses[t.id] ?? 'pending';
      if (hideDone && st === 'done') return false;
      return true;
    });

    // Etiquetas flotantes a 0.45 m del suelo (limitadas a máx. 110 para no saturar lotes enormes)
    const showAllLabels = visibleTargets.length <= 110;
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

        // Cruz central del hoyo del poste
        const c = 0.1;
        crossVerts.push(
          w.x - c, w.y + 0.022, w.z, w.x + c, w.y + 0.022, w.z,
          w.x, w.y + 0.022, w.z - c, w.x, w.y + 0.022, w.z + c,
        );

        // Poste fantasma 3D a altura real (2.0–2.2 m)
        if (showGhostStructure) {
          const postH = Math.max(1.8, t.height || 2.1);
          const ghostMat = new THREE.MeshStandardMaterial({
            color: st === 'done' ? '#16a34a' : '#b45309',
            transparent: true,
            opacity: st === 'done' ? 0.25 : 0.44,
            roughness: 0.7,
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

    // 3. Cableado fantasma superior (emparrado completo en el aire)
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
        const m2 = new THREE.LineBasicMaterial({ color: '#cbd5e1', transparent: true, opacity: 0.38 });
        this.layoutGroup.add(new THREE.LineSegments(g2, m2));
      }
    }
  }

  private renderFrame(time: number, xrFrame?: XRFrame): void {
    if (this.disposed) return;

    const dt = Math.min(0.1, (time - this.lastFrameTime) / 1000);
    this.lastFrameTime = time;

    let camPos: Vec3 = { x: 0, y: 1.6, z: 0 };
    let camForwardXZ = { x: 0, z: -1 };

    if (this.mode === 'webxr' && xrFrame && this.xrRefSpace) {
      // Actualizar retícula desde hit-test real de ARCore/WebXR
      if (this.xrHitTestSource) {
        const hitResults = xrFrame.getHitTestResults(this.xrHitTestSource);
        if (hitResults.length > 0) {
          const pose = hitResults[0].getPose(this.xrRefSpace);
          if (pose) {
            this.reticleValid = true;
            this.reticlePos = {
              x: pose.transform.position.x,
              y: pose.transform.position.y,
              z: pose.transform.position.z,
            };
            this.reticleGroup.visible = true;
            this.reticleGroup.position.set(this.reticlePos.x, this.reticlePos.y + 0.008, this.reticlePos.z);
            this.reticleRingMat.color.set('#22c55e');
            this.reticleDotMat.color.set('#22c55e');
          }
        } else {
          this.reticleValid = false;
          this.reticleRingMat.color.set('#ef4444');
          this.reticleDotMat.color.set('#ef4444');
        }
      }

      const xrCam = this.renderer.xr.getCamera();
      const wp = new THREE.Vector3();
      const wd = new THREE.Vector3();
      xrCam.getWorldPosition(wp);
      xrCam.getWorldDirection(wd);
      camPos = { x: wp.x, y: wp.y, z: wp.z };
      camForwardXZ = { x: wd.x, z: wd.z };
    } else if (this.mode === 'simulator') {
      // Movimiento humano en 1ª persona (WASD / Flechas / D-pad táctil)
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

      // Proyectar rayo central de cámara sobre el plano del piso y = 0 para la retícula
      const rayDir = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
      if (rayDir.y < -0.04) {
        const tHit = Math.min(24, -this.simPos.y / rayDir.y);
        this.reticlePos = {
          x: this.simPos.x + rayDir.x * tHit,
          y: 0,
          z: this.simPos.z + rayDir.z * tHit,
        };
        this.reticleValid = true;
        this.reticleGroup.visible = true;
        this.reticleGroup.position.set(this.reticlePos.x, 0.012, this.reticlePos.z);
        this.reticleRingMat.color.set('#22c55e');
        this.reticleDotMat.color.set('#22c55e');
      } else {
        this.reticleValid = false;
        this.reticleRingMat.color.set('#ef4444');
        this.reticleDotMat.color.set('#ef4444');
      }
    }

    // Calcular objetivo más cercano y animar halo pulsante (< 1.5 m) / anillo verde neón (< 15 cm)
    let nearestGuide: NearestTargetGuide | null = null;
    if (this.sceneData.anchor) {
      // Usar la retícula del suelo cuando es válida para máxima precisión al apuntar el hoyo
      const refPos = this.reticleValid ? this.reticlePos : camPos;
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

    // Emitir telemetría al HUD a ~10 Hz para mantener 60 FPS fluidos
    if (time - this.lastTelemetryEmit >= 100) {
      this.lastTelemetryEmit = time;
      this.onTelemetry({
        reticleValid: this.reticleValid,
        reticlePos: { ...this.reticlePos },
        cameraPos: camPos,
        nearestGuide,
      });
    }
  }

  public async stopSession(): Promise<void> {
    this.renderer.setAnimationLoop(null);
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

    disposeObjectTree(this.scene);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
