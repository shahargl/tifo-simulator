import * as THREE from 'three';
import { loadWardrobe } from '../crowd/baked-wardrobe';
import { capoPair } from '../crowd/capo-pair';
import { terraceAnchor } from '../crowd/capo-terrace';
import { buildCrowd, type CrowdLayer } from '../crowd/layer';
import { prepareMatchdayFlags } from '../crowd/matchday-flags';
import type { CrowdProfile } from '../crowd/types';
import { buildSeatStore, seatId, seatPaletteId, type SeatPlanFile, type SeatStore } from '../geometry/seatplan';
import type { StairMark } from '../geometry/stair-marks';
import { detectVomitories, type Vomitory } from '../geometry/vomitories';
import { buildCameraBounds } from '../render/camera-bounds';
import { framePolicy } from '../render/frame-policy';
import { fxStage } from '../render/fx-layer';
import { buildPitch } from '../render/pitch';
import { buildPodiums } from '../render/podiums';
import { buildRoof } from '../render/roof';
import { buildSurroundings, createStage, type LightMode } from '../render/scene';
import { createScoreboard } from '../render/scoreboard';
import { buildShell } from '../render/shell';
import { buildSeats, buildTerraces } from '../render/stands';
import { buildStructures } from '../render/structures';
import type { StadiumSpec, StandSide, TenantSpec } from '../spec/types';
import { defaultTenant, forTenant, pickTenant } from '../tenant';
import { compileBlueprint, type CompileResult } from '../tifo/primitives/compiler';
import { stadiumGeometryVersion } from '../tifo/primitives/geometry-version';
import type { TifoBlueprint } from '../tifo/primitives/schema';
import type { TifoPlayer } from '../tifo/render';
import {
  type BalconyFasciaSpec,
  computeBalconyFasciaSpec,
  extractStadiumAIContext,
  latOf,
  resolveSpanQuery,
  resolveWhereSeats,
  standFrame,
  viewerLeftIsMinS,
  type ResolvedSpanAdvice,
  type SpanRegionQuery,
  type StadiumAIContext,
} from '../tifo/primitives/stand-address';
import { venueCameras, venueFor, type CameraPreset } from '../venues';
import { createMatch } from './match';

async function loadJson<T>(path: string): Promise<T> {
  const r = await fetch(path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${r.status} loading ${path}`);
  return r.json() as Promise<T>;
}

export interface MountControllerOptions {
  canvas: HTMLCanvasElement;
  stadium: string;
  tenant?: string;
  lighting?: LightMode;
  deferInitialCast?: boolean;
  onProgress?: (pct: number, label: string) => void;
}

export interface PickedSeat {
  seatId: string;
  stand: StandSide;
}

export interface FrameCapture {
  resize(width: number, height: number): void;
  bounds(id: string): THREE.Box3 | undefined;
  render(time: number, position: THREE.Vector3, target: THREE.Vector3, fov: number): HTMLCanvasElement;
}

export interface StadiumController {
  captureFrames(record: (capture: FrameCapture) => Promise<void>): Promise<void>;
  readonly stadium: string;
  readonly spec: StadiumSpec;
  readonly tenant?: TenantSpec;
  readonly store: SeatStore;
  readonly vomitories: readonly Vomitory[];
  readonly geometryVersion: string;
  readonly aiContext: StadiumAIContext;
  readonly cameras: readonly CameraPreset[];
  readonly stands: readonly StandSide[];
  resolveSpan(stand: StandSide, region?: SpanRegionQuery): ResolvedSpanAdvice;
  resolveBalconyFascia(stand: StandSide): BalconyFasciaSpec | null;
  applyBlueprint(bp: TifoBlueprint, allowBlob?: boolean): Promise<CompileResult>;
  setLighting(mode: LightMode): void;
  focusStand(target: StandSide | 'aerial' | 'midfield', instant?: boolean, gateId?: string): void;
  /** Smoothly zoom camera toward the clicked stand point (two-stage: section close-up → front-row detail). */
  zoomToStandAt(clientX: number, clientY: number): PickedSeat | null;
  setCamera(id: string, instant?: boolean): void;
  setOrbitEnabled(enabled: boolean): void;
  pickSeatAt(clientX: number, clientY: number): PickedSeat | null;
  pickStandUAt(clientX: number, clientY: number, stand: StandSide): number | null;
  pickElementAt(clientX: number, clientY: number): string | null;
  setHighlightedElement(elementId: string | null): void;
  /** Re-trigger vertical Manuela pulley hoist-up animation from the bottom rail. */
  replayHoist(): void;
  /** Access live timeline player when the active blueprint defines a timed `show`. */
  getShowPlayer(): TifoPlayer | undefined;
  captureSnapshot(mime?: 'image/webp' | 'image/png', quality?: number): string;
  dispose(): void;
}

/**
 * Mounts an embeddable, disposable 3D stadium viewport for the Tifo Studio split-pane editor.
 * Reuses the exact same rendering, crowd, lighting, and LoadedTifo hot-swap seams as the main simulator.
 */
export async function mountStadiumController(opts: MountControllerOptions): Promise<StadiumController> {
  const { canvas, stadium, onProgress } = opts;
  const report = (pct: number, label: string) => onProgress?.(pct, label);
  const base = `/stadiums/${stadium}`;

  report(8, 'טוען נתוני אצטדיון…');
  const wardrobeReady = loadWardrobe();
  const [fullSpec, plan, osm, venue] = await Promise.all([
    loadJson<StadiumSpec>(`${base}/stadium.json`),
    loadJson<SeatPlanFile>(`${base}/derived/seatplan.json`),
    loadJson<{ contextBuildings: { footprint: [number, number][]; height: number | null }[] }>(`${base}/derived/osm-frame.json`),
    venueFor(stadium),
  ]);

  const tenant = pickTenant(fullSpec, opts.tenant) ?? defaultTenant(fullSpec);
  const spec = forTenant(fullSpec, tenant);

  report(24, 'בונה יציעים ומושבים…');
  const store = buildSeatStore(spec, plan);
  const flagPrints = prepareMatchdayFlags(spec.matchdayFlags?.designs ?? [], store, true);

  const stage = createStage(canvas, spec);
  const { scene, camera, controls, composer, renderer } = stage;

  const surroundings = buildSurroundings(spec, osm.contextBuildings);
  const pitch = buildPitch(spec, renderer);
  const vomitories = detectVomitories(spec, store);
  const stairMarks: StairMark[] = [];
  const terraces = (venue.terraces ?? buildTerraces)(store, {
    fences: spec.structures.supporterFences,
    vomitories,
    stairMarks: venue.collectStairs ? stairMarks : undefined,
  });
  const seats = buildSeats(spec, store);
  const roof = spec.envelope.roof ? buildRoof(spec, store) : null;
  const shell = roof ?? buildShell(spec, store);
  scene.add(surroundings, pitch, terraces, seats.mesh, shell);

  const signage = venue.signage?.();
  if (signage) scene.add(signage.group);
  const podiums = buildPodiums(spec, vomitories, store, shell.crown);
  scene.add(podiums.group);

  const capoAnchors = (spec.structures.capoPlatforms ?? []).map((p) => terraceAnchor(p, vomitories));
  const cameras = venueCameras(venue, spec, capoAnchors, camera.aspect);
  const leaders = (spec.structures.capoPlatforms ?? []).map((p) => capoPair(p, vomitories));
  for (const l of leaders) scene.add(l.group);

  const st = buildStructures(spec, store);
  scene.add(st.group);

  const cameraBounds = buildCameraBounds(
    renderer,
    scene,
    [surroundings, pitch, terraces, seats.mesh, shell, podiums.group, st.group],
    { bowl: [terraces, seats.mesh, shell, podiums.group, st.group] },
  );
  stage.setCameraBounds(cameraBounds);

  const floodlights = roof && !st.floodlights.rigs.length ? roof.floodlights : st.floodlights;
  stage.attachFloodlights(floodlights);

  fxStage.renderer = renderer;
  fxStage.floodlights = floodlights.rigs.map((r) => r.pos.clone());
  fxStage.boards = {
    halfL: spec.pitch.length / 2 + spec.structures.boards.offset,
    halfW: spec.pitch.width / 2 + spec.structures.boards.offset,
    y: spec.structures.boards.height / 2,
  };
  {
    const xs = spec.envelope.outline.map((p) => p[0]);
    const zs = spec.envelope.outline.map((p) => p[1]);
    fxStage.bounds = new THREE.Box3(
      new THREE.Vector3(Math.min(...xs) - 20, 0, Math.min(...zs) - 20),
      new THREE.Vector3(Math.max(...xs) + 20, 80, Math.max(...zs) + 20),
    );
  }
  stage.registerEmissive(st.boards.material, 0.55, 1.6);
  for (const g of podiums.glazing) stage.registerEmissive(g, 0.05, 1.1);
  for (const e of roof?.emissives ?? []) stage.registerEmissive(e.material, e.day, e.night, e.golden);

  const scoreboard = createScoreboard(venue.clubScreens ? undefined : spec.name.en, tenant?.club);
  for (const s of st.screens) {
    const m = s.material as THREE.MeshStandardMaterial;
    m.emissiveMap = scoreboard.texture;
    m.color.set('#000');
    stage.registerEmissive(m, 2.2, 1.4);
  }

  report(55, 'מלביש את היציעים…');
  const [wardrobe, prints] = await Promise.all([wardrobeReady, flagPrints, podiums.banners.ready]);
  const outfitNames = wardrobe.names;
  const crowd: CrowdLayer = buildCrowd(store, wardrobe.atlas, prints.flags, stairMarks.length);
  scene.add(crowd.group);
  for (const [mesh, mat] of crowd.aoStandIns) stage.setAOStandIn(mesh, mat);

  // Real seat colors
  const seatPal = new Map(spec.seating.palette.map((p) => [p.id, new THREE.Color(p.hex)]));
  const c = new THREE.Color();
  for (let i = 0; i < store.count; i++) {
    c.copy(seatPal.get(seatPaletteId(spec, store, i))!);
    seats.setColor(i, c);
  }
  seats.commit();

  const noOpReplay = {
    clear() {},
    message() {},
    attach() {},
    update() {},
  };

  let sceneRevision = 0;
  let lightMode: LightMode = opts.lighting ?? 'night';

  const match = createMatch({
    spec,
    tenant,
    venue,
    signage,
    stage,
    seats,
    store,
    vomitories,
    anchors: capoAnchors,
    leaders,
    stairMarks,
    crowd,
    atlas: wardrobe.atlas,
    prints,
    replay: noOpReplay,
    initialDisplay: '',
    loadProfile: (file) => loadJson<CrowdProfile>(`${base}/${file}`),
    showScore: (m) => scoreboard.show(m && (m.home || m.away) ? { home: m.home ?? tenant?.club, away: m.away } : null),
    setAbsent(ids) {
      if (!ids?.length) return seats.setHidden(() => false);
      const want = new Set(ids);
      seats.setHidden((i) => want.has(seatId(store, i)));
    },
    onTifo() {
      sceneRevision++;
    },
    onCrowd() {
      sceneRevision++;
    },
    queueLink() {},
  });

  function setLighting(mode: LightMode) {
    lightMode = mode;
    stage.setLight(mode);
    match.setNight(mode === 'night');
    sceneRevision++;
  }

  let fly: { from: THREE.Vector3; to: THREE.Vector3; tf: THREE.Vector3; tt: THREE.Vector3; f0: number; f1: number; t: number } | null =
    null;
  const onControlsStart = () => {
    fly = null;
  };
  controls.addEventListener('start', onControlsStart);

  function flyToVec(pos: THREE.Vector3, target: THREE.Vector3, fov: number, instant = false) {
    if (instant) {
      fly = null;
      camera.position.copy(pos);
      controls.target.copy(target);
      camera.fov = fov;
      camera.updateProjectionMatrix();
      controls.update();
      camera.updateMatrixWorld();
      sceneRevision++;
      return;
    }
    fly = {
      from: camera.position.clone(),
      to: pos.clone(),
      tf: controls.target.clone(),
      tt: target.clone(),
      f0: camera.fov,
      f1: fov,
      t: 0,
    };
  }

  function setCamera(id: string, instant = false) {
    const p = cameras.find((cam) => cam.id === id) ?? cameras[0];
    if (!p) return;
    flyToVec(new THREE.Vector3(...p.pos), new THREE.Vector3(...p.target), p.fov ?? 45, instant);
  }

  function focusStand(target: StandSide | 'aerial' | 'midfield', instant = false, gateId?: string) {
    if (target === 'aerial') {
      setCamera('aerial', instant);
      return;
    }
    if (target === 'midfield') {
      // Stand right on the center spot looking slightly upward toward the primary/requested stand;
      // keeping target just 2.4 m ahead of camera centers the OrbitControls pivot right on midfield
      // so dragging spins 360° cleanly around all four stands from pitch level.
      const lookStand: StandSide =
        gateId === 'north' || gateId === 'south' || gateId === 'east' || gateId === 'west'
          ? gateId
          : stands.includes('north')
            ? 'north'
            : stands[0] ?? 'north';
      const lx = lookStand === 'north' ? 1 : lookStand === 'south' ? -1 : 0;
      const lz = lookStand === 'east' ? 1 : lookStand === 'west' ? -1 : 0;
      const pos = new THREE.Vector3(-lx * 1.2, 2.1, -lz * 1.2);
      const aim = new THREE.Vector3(lx * 1.2, 2.35, lz * 1.2);
      flyToVec(pos, aim, 60, instant);
      return;
    }
    const gateBlocks = gateId
      ? new Set(spec.gates?.find((g) => g.id === gateId && g.stand === target)?.blocks ?? [])
      : null;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let n = 0;
    for (let i = 0; i < store.count; i++) {
      if (store.stand[i] !== target) continue;
      if (gateBlocks && gateBlocks.size > 0 && !gateBlocks.has(store.sections[store.section[i]].name)) continue;
      sx += store.position[i * 3];
      sy += store.position[i * 3 + 1];
      sz += store.position[i * 3 + 2];
      n++;
    }
    if (n === 0 && gateBlocks) {
      // Fallback to entire stand if gate blocks weren't matched
      focusStand(target, instant);
      return;
    }
    if (n === 0) {
      setCamera('aerial', instant);
      return;
    }
    const cx = sx / n;
    const cy = sy / n;
    const cz = sz / n;
    // Aim orthogonally from across the pitch toward the stand/gate center
    let ux = 0;
    let uz = 0;
    if (target === 'north') ux = -1;
    else if (target === 'south') ux = 1;
    else if (target === 'east') uz = -1;
    else uz = 1;
    // Zoom in slightly tighter when targeting a specific touchline gate (e.g. Gate 2, 13, 7, 8)
    const dist = gateBlocks && gateBlocks.size > 0 ? 58 : target === 'north' || target === 'south' ? 66 : 76;
    flyToVec(new THREE.Vector3(cx + ux * dist, cy + 9, cz + uz * dist), new THREE.Vector3(cx, cy - 1, cz), 50, instant);
  }

  // Load default home crowd so the stands are immediately alive
  report(78, 'ממלא את היציעים…');
  setLighting(lightMode);
  const defaultCrowdId = spec.crowds?.[0]?.id;
  if (defaultCrowdId) {
    await match.applyCrowd(defaultCrowdId, false, Boolean(opts.deferInitialCast));
  }

  const stands = (Object.keys(spec.stands) as StandSide[]).filter((s) => Boolean(spec.stands[s]));
  const primaryStand: StandSide = stands.includes('north') ? 'north' : stands[0] ?? 'north';
  focusStand(primaryStand, true);

  const geometryVersion = stadiumGeometryVersion(spec, store);
  const aiContext = extractStadiumAIContext(spec, store, vomitories, geometryVersion, outfitNames.keys());
  const blueprintTextures = new Map<string, Promise<THREE.Texture>>();

  const timer = new THREE.Timer();
  timer.connect(document);
  const drawFrame = framePolicy(camera, stage.quality === 'performance');
  const seatPixels = stage.quality === 'performance' ? 9 : stage.quality === 'auto' ? 4 : 0;
  const invalidate = () => {
    sceneRevision++;
  };
  const onContextLost = (e: Event) => {
    e.preventDefault();
  };
  window.addEventListener('resize', invalidate);
  document.addEventListener('visibilitychange', invalidate);
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', invalidate);

  let disposed = false;
  let loopStarted = false;
  let capturing = false;
  let frames = 0;

  function startRenderLoop() {
    if (loopStarted || disposed) return;
    loopStarted = true;
    renderer.setAnimationLoop((now) => {
      if (disposed || capturing) return;
      timer.update();
      if (frames >= 3 && document.hidden) return;
      const dt = timer.getDelta();
      if (fly) {
        fly.t = Math.min(1, fly.t + dt / 1.15);
        const k = fly.t < 0.5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
        camera.position.lerpVectors(fly.from, fly.to, k);
        controls.target.lerpVectors(fly.tf, fly.tt, k);
        camera.fov = fly.f0 + (fly.f1 - fly.f0) * k;
        camera.updateProjectionMatrix();
        if (fly.t >= 1) fly = null;
      } else {
        stage.keyNav(dt);
      }
      controls.update();
      stage.clampView(fly !== null, dt);

      const near = THREE.MathUtils.clamp(camera.position.distanceTo(controls.target) * 0.012, 0.3, 6);
      if (Math.abs(near - camera.near) > 0.05) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      const active =
        frames < 3 ||
        !!fly ||
        Boolean(match.tifoView?.isHoisting?.()) ||
        Boolean(match.tifoView?.player?.playing());
      const animated = match.crowdId !== 'none' || !!match.currentTifo;
      if (!drawFrame(now, sceneRevision + match.revision, animated, active)) return;
      if (seatPixels) seats.updateDetail(camera, canvas.height, seatPixels);
      match.update(timer.getElapsed(), false, canvas);
      composer.render();
      frames++;
    });
  }

  if (opts.deferInitialCast) {
    report(85, 'מכין את התפאורה…');
  } else {
    startRenderLoop();
    report(100, 'מוכן!');
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  // Fast seatId → index map for 3D element highlighting & picking
  const seatIndexById = new Map<string, number>();
  for (let i = 0; i < store.count; i++) {
    seatIndexById.set(seatId(store, i), i);
  }

  // 3D interactive object registry & highlight overlay (hover layer or right-click directly in 3D!)
  interface ElementObjectMeta {
    id: string;
    kind: string;
    stand: StandSide;
    box: THREE.Box3;
    bannerGeom?: THREE.BufferGeometry;
    pyroPoints?: Float32Array;
    seatIndices?: Set<number>;
  }
  const elementMeta = new Map<string, ElementObjectMeta>();
  const pickableBanners: THREE.Mesh[] = [];
  const pickableBannerMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  const highlightGroup = new THREE.Group();
  highlightGroup.renderOrder = 999;
  scene.add(highlightGroup);
  let highlightedId: string | null = null;

  function clearHighlightMeshes() {
    while (highlightGroup.children.length > 0) {
      const child = highlightGroup.children.pop()!;
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments || child instanceof THREE.Points) {
        child.geometry.dispose();
        const m = child.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      }
    }
  }

  function renderHighlight(id: string | null) {
    clearHighlightMeshes();
    highlightedId = id;
    if (!id) {
      sceneRevision++;
      return;
    }
    const meta = elementMeta.get(id);
    if (!meta) {
      sceneRevision++;
      return;
    }

    // 1. Curved banner mesh: clean bright gold perimeter border floating 0.25 m above surface (zero z-fighting or zebra bleed!)
    if (meta.bannerGeom) {
      const lifted = meta.bannerGeom.clone();
      lifted.translate(0, 0.22, 0);
      const wire = new THREE.LineSegments(
        new THREE.EdgesGeometry(lifted, 35),
        new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 1.0, depthTest: false }),
      );
      wire.renderOrder = 1000;
      const boxSize = new THREE.Vector3();
      const boxCenter = new THREE.Vector3();
      meta.box.getSize(boxSize);
      meta.box.getCenter(boxCenter);
      const frameGeo = new THREE.EdgesGeometry(
        new THREE.BoxGeometry(Math.max(1.2, boxSize.x + 0.6), Math.max(0.8, boxSize.y + 0.6), Math.max(1.2, boxSize.z + 0.6)),
      );
      const frame = new THREE.LineSegments(
        frameGeo,
        new THREE.LineBasicMaterial({ color: 0xffd43b, transparent: true, opacity: 0.9, depthTest: false }),
      );
      frame.position.copy(boxCenter);
      frame.renderOrder = 1000;
      highlightGroup.add(wire, frame);
      sceneRevision++;
      return;
    }

    // 2. Bounding wireframe wrapping the layer's exact 3D volume (never obscure live flames/flashes underneath!)
    if (!meta.box.isEmpty()) {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      meta.box.getSize(size);
      meta.box.getCenter(center);
      const boxGeo = new THREE.BoxGeometry(
        Math.max(1.5, size.x + 1.0),
        Math.max(1.8, size.y + 1.0),
        Math.max(1.5, size.z + 1.0),
      );
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(boxGeo),
        new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85, depthTest: false }),
      );
      edges.position.copy(center);
      edges.renderOrder = 999;
      boxGeo.dispose();
      highlightGroup.add(edges);
    }
    sceneRevision++;
  }

  function rebuildElementRegistry(bp: TifoBlueprint, compiled: CompileResult) {
    for (const m of pickableBanners) m.geometry.dispose();
    pickableBanners.length = 0;
    for (const meta of elementMeta.values()) meta.bannerGeom?.dispose();
    elementMeta.clear();

    const pos = store.position;
    const bannerById = new Map(compiled.loaded.banners.map((b) => [b.mesh.element, b.mesh]));

    for (const el of bp.elements) {
      if (el.hidden) continue;
      const stand: StandSide = el.stand ?? el.proceduralBanner?.stand ?? el.proceduralSeats?.stand ?? el.dress?.area.stand ?? bp.stands[0] ?? stands[0] ?? 'north';
      const box = new THREE.Box3();

      // Banners: build exact curved BufferGeometry for pixel-accurate picking + highlighting
      const bMesh = bannerById.get(el.id);
      if (bMesh) {
        const g = new THREE.BufferGeometry();
        const verts = new Float32Array(bMesh.positions);
        g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
        g.setIndex(bMesh.indices);
        g.computeBoundingBox();
        if (g.boundingBox) box.copy(g.boundingBox);

        const pickMesh = new THREE.Mesh(g.clone(), pickableBannerMat);
        pickMesh.userData.elementId = el.id;
        pickMesh.updateMatrixWorld(true);
        pickableBanners.push(pickMesh);

        elementMeta.set(el.id, { id: el.id, kind: el.kind, stand, box, bannerGeom: g });
        continue;
      }

      // Pyro: collect exact compiled seat positions
      if (el.kind === 'pyro') {
        const specEl = compiled.loaded.spec.elements.find((e) => e.id === el.id);
        const ids = specEl?.placement?.seats ?? el.placement?.seats ?? [];
        const indices: number[] = [];
        for (const sid of ids) {
          const idx = seatIndexById.get(sid);
          if (idx !== undefined) indices.push(idx);
        }
        if (!indices.length) {
          const sel = resolveWhereSeats(store, vomitories, stand, el.placement);
          for (let k = 0; k < sel.seats.length; k += Math.max(1, Math.floor(sel.seats.length / 40))) {
            indices.push(sel.seats[k]);
          }
        }
        const pts = new Float32Array(indices.length * 3);
        const v = new THREE.Vector3();
        for (let k = 0; k < indices.length; k++) {
          const idx = indices[k];
          const x = pos[idx * 3];
          const y = pos[idx * 3 + 1] + 2.1;
          const z = pos[idx * 3 + 2];
          pts[k * 3] = x;
          pts[k * 3 + 1] = y;
          pts[k * 3 + 2] = z;
          box.expandByPoint(v.set(x, y, z));
        }
        elementMeta.set(el.id, {
          id: el.id,
          kind: el.kind,
          stand,
          box,
          pyroPoints: pts,
          seatIndices: new Set(indices),
        });
        continue;
      }

      // Seat patterns / smoke / streamers / fireworks: resolve stand where-region into 3D Box3 + seatIndices
      const where = el.proceduralSeats?.where ?? el.region ?? el.placement;
      const sel = resolveWhereSeats(store, vomitories, stand, where);
      const seatSet = new Set<number>(sel.seats);
      const v = new THREE.Vector3();
      for (const idx of sel.seats) {
        box.expandByPoint(v.set(pos[idx * 3], pos[idx * 3 + 1] + 1.1, pos[idx * 3 + 2]));
      }
      if (el.kind === 'fireworks' && !box.isEmpty()) {
        box.min.y += 18;
        box.max.y += 38;
      }
      elementMeta.set(el.id, { id: el.id, kind: el.kind, stand, box, seatIndices: seatSet });
    }

    if (highlightedId) renderHighlight(elementMeta.has(highlightedId) ? highlightedId : null);
  }

  function pickSeatAt(clientX: number, clientY: number): PickedSeat | null {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(terraces, true);
    if (!hits.length) return null;
    const p = hits[0].point;
    let bestIdx = -1;
    let bestD2 = 16; // within 4 m of terrace hit
    const pos = store.position;
    for (let i = 0; i < store.count; i++) {
      const dx = pos[i * 3] - p.x;
      const dy = pos[i * 3 + 1] - p.y;
      const dz = pos[i * 3 + 2] - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return null;
    return {
      seatId: seatId(store, bestIdx),
      stand: store.stand[bestIdx] as StandSide,
    };
  }

  function zoomToStandAt(clientX: number, clientY: number): PickedSeat | null {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const targets: THREE.Object3D[] = [terraces, ...pickableBanners];
    const hits = raycaster.intersectObjects(targets, true);
    if (!hits.length) return null;
    const p = hits[0].point;

    // Resolve nearest seat to derive stand identity + exact inward pitchward facing (works on curved bowls too)
    let bestIdx = -1;
    let bestD2 = 64; // within 8 m so banners/parapets near seats resolve cleanly
    const pos = store.position;
    for (let i = 0; i < store.count; i++) {
      const dx = pos[i * 3] - p.x;
      const dy = pos[i * 3 + 1] - p.y;
      const dz = pos[i * 3 + 2] - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return null;

    const stand = store.stand[bestIdx] as StandSide;
    let fx = store.facing[bestIdx * 2];
    let fz = store.facing[bestIdx * 2 + 1];
    const flen = Math.hypot(fx, fz);
    if (flen > 1e-4) {
      fx /= flen;
      fz /= flen;
    } else {
      fx = stand === 'north' ? -1 : stand === 'south' ? 1 : 0;
      fz = stand === 'east' ? -1 : stand === 'west' ? 1 : 0;
    }

    const target = new THREE.Vector3(p.x, Math.max(1.2, p.y + 0.8), p.z);
    const curDist = camera.position.distanceTo(target);
    // Two-stage zoom: far/aerial → tight section view (18m); already close → front-row fan close-up (8.5m)
    const closeStage = curDist <= 26;
    const dist = closeStage ? 8.5 : 18;
    const liftY = closeStage ? 1.4 : 2.6;
    const fov = closeStage ? 34 : 40;
    const dest = new THREE.Vector3(target.x + fx * dist, Math.max(2.2, target.y + liftY), target.z + fz * dist);
    flyToVec(dest, target, fov, false);

    return {
      seatId: seatId(store, bestIdx),
      stand,
    };
  }

  // Precompute lateral bounds [sMin, sMax] per stand for 0..1 continuous Photoshop drag positioning
  const standLatBounds = new Map<StandSide, [number, number]>();
  for (const s of stands) {
    const f = standFrame(s);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < store.count; i++) {
      if (store.stand[i] !== s) continue;
      const v = store.position[i * 3 + f.lat];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (Number.isFinite(lo) && hi > lo) standLatBounds.set(s, [lo, hi]);
  }

  function pickStandUAt(clientX: number, clientY: number, stand: StandSide): number | null {
    const bounds = standLatBounds.get(stand);
    if (!bounds) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(terraces, true);
    if (!hits.length) return null;
    const p = hits[0].point;
    const f = standFrame(stand);
    const sVal = latOf(f, [p.x, p.y, p.z], 0);
    const raw = (sVal - bounds[0]) / Math.max(1e-3, bounds[1] - bounds[0]);
    const u = viewerLeftIsMinS(stand) ? raw : 1 - raw;
    return Math.max(0, Math.min(1, u));
  }

  function pickElementAt(clientX: number, clientY: number): string | null {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);

    // Priority 1: Pixel-accurate raycast against active 3D banners (dropBanner / frontBanner)
    if (pickableBanners.length > 0) {
      const bHits = raycaster.intersectObjects(pickableBanners, false);
      if (bHits.length > 0) {
        const eid = bHits[0].object.userData.elementId as string | undefined;
        if (eid) return eid;
      }
    }

    // Priority 2: Raycast stadium terraces → nearest seat → match pyro clusters first, then cards/flags/smoke/streamers
    const tHits = raycaster.intersectObject(terraces, true);
    if (!tHits.length) return null;
    const p = tHits[0].point;

    // Check if cursor is right over a pyro/strobe point (within 3.8 m)
    let closestPyro: { id: string; d2: number } | null = null;
    for (const meta of elementMeta.values()) {
      if (meta.kind !== 'pyro' || !meta.pyroPoints) continue;
      const arr = meta.pyroPoints;
      for (let i = 0; i < arr.length; i += 3) {
        const dx = arr[i] - p.x;
        const dy = arr[i + 1] - p.y;
        const dz = arr[i + 2] - p.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 14.5 && (!closestPyro || d2 < closestPyro.d2)) {
          closestPyro = { id: meta.id, d2 };
        }
      }
    }
    if (closestPyro) return closestPyro.id;

    // Nearest seat on the terrace
    let bestIdx = -1;
    let bestD2 = 16;
    const pos = store.position;
    for (let i = 0; i < store.count; i++) {
      const dx = pos[i * 3] - p.x;
      const dy = pos[i * 3 + 1] - p.y;
      const dz = pos[i * 3 + 2] - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return null;

    // Match top-most non-banner layer covering that seat (cards/handFlags preferred over ambient smoke)
    let fallback: string | null = null;
    for (const meta of elementMeta.values()) {
      if (!meta.seatIndices?.has(bestIdx)) continue;
      if (meta.kind === 'cards' || meta.kind === 'handFlags' || meta.kind === 'streamers') {
        return meta.id;
      }
      fallback ??= meta.id;
    }
    return fallback;
  }

  return {
    stadium,
    spec,
    tenant,
    store,
    vomitories,
    geometryVersion,
    aiContext,
    cameras,
    stands,
    resolveSpan: (stand, region = 'all') => resolveSpanQuery(store, vomitories, stand, region),
    resolveBalconyFascia: (stand) => computeBalconyFasciaSpec(store, vomitories, stand),
    async applyBlueprint(bp, allowBlob = true) {
      const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { textureCache: blueprintTextures, allowBlob });
      await match.applyLoadedTifo(compiled.loaded, true);
      rebuildElementRegistry(bp, compiled);
      if (bp.lighting !== lightMode) setLighting(bp.lighting);
      if (bp.show) match.tifoView?.player?.play();
      sceneRevision++;
      startRenderLoop();
      return compiled;
    },
    setLighting,
    focusStand,
    zoomToStandAt,
    setCamera,
    setOrbitEnabled(enabled: boolean) {
      controls.enabled = enabled;
    },
    pickSeatAt,
    pickStandUAt,
    pickElementAt,
    setHighlightedElement: renderHighlight,
    replayHoist() {
      match.tifoView?.replayHoist?.();
      invalidate();
    },
    getShowPlayer() {
      return match.tifoView?.player;
    },
    async captureFrames(record) {
      if (disposed || capturing) throw new Error('Viewport unavailable');
      const previous = camera.clone();
      const player = match.tifoView?.player;
      const savedTime = player?.time() ?? 0;
      const playing = player?.playing();
      const orbit = controls.enabled;
      capturing = true;
      try {
        controls.enabled = false;
        highlightGroup.visible = false;
        player?.pause();
        camera.near = 0.3;
        await record({
          resize: (width, height) => stage.setCaptureSize({ width, height }),
          bounds: (id) => elementMeta.get(id)?.box.clone(),
          render(time, position, target, fov) {
            if (disposed || renderer.getContext().isContextLost()) throw new Error('Lost viewport');
            camera.position.copy(position);
            camera.lookAt(target);
            camera.fov = fov;
            camera.updateProjectionMatrix();
            camera.updateMatrixWorld();
            player?.seek(time);
            if (seatPixels) seats.updateDetail(camera, canvas.height, seatPixels);
            match.update(time, false, canvas);
            composer.render();
            return canvas;
          },
        });
      } finally {
        capturing = false;
        if (!disposed) {
          highlightGroup.visible = true;
          controls.enabled = orbit;
          camera.copy(previous);
          stage.setCaptureSize();
          player?.seek(savedTime);
          timer.update();
          match.update(timer.getElapsed(), false, canvas);
          if (playing) player?.play();
          invalidate();
        }
      }
    },
    captureSnapshot(mime = 'image/webp', quality = 0.9) {
      composer.render();
      try {
        return canvas.toDataURL(mime, quality);
      } catch {
        return canvas.toDataURL('image/png');
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      renderer.setAnimationLoop(null);
      controls.removeEventListener('start', onControlsStart);
      window.removeEventListener('resize', invalidate);
      document.removeEventListener('visibilitychange', invalidate);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', invalidate);
      match.dispose();
      timer.dispose();
      controls.dispose();
      clearHighlightMeshes();
      for (const m of pickableBanners) m.geometry.dispose();
      pickableBanners.length = 0;
      for (const meta of elementMeta.values()) meta.bannerGeom?.dispose();
      elementMeta.clear();
      pickableBannerMat.dispose();
      for (const texPromise of blueprintTextures.values()) {
        void texPromise.then((t) => t.dispose()).catch(() => {});
      }
      blueprintTextures.clear();
      // Free remaining GPU geometries & materials in the scene before releasing the WebGL context
      scene.traverse((obj) => {
        if ('geometry' in obj && obj.geometry instanceof THREE.BufferGeometry) {
          obj.geometry.dispose();
        }
        if ('material' in obj && obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat && typeof (mat as THREE.Material).dispose === 'function') {
              (mat as THREE.Material).dispose();
            }
          }
        }
      });
      stage.disposeStage();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
