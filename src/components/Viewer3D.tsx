import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { animateDoors, buildCornerPost, buildDeployable, buildElement, buildSlotHandle, buildWire, collectDoors, entityMatrix, setDoorOpen } from '../blueprint/meshes.ts';
import type { DoorAnim } from '../blueprint/meshes.ts';
import { gameModel, onModelLoaded, pieceManifest } from '../blueprint/models.ts';
import { activePieces, aimBox, rayBox } from '../blueprint/pieces.ts';
import type { AimBox } from '../blueprint/pieces.ts';
import { FLOOR_T, FOUNDATION_TOP, GROUND_Y, HATCH_INFO, KINDS, PLACE_DISTANCE, isHatch } from '../blueprint/catalog.ts';
import type { Attach, Blueprint, Transform, Deployable, DeployableKind, ElementKind, Resolved, ResolvedDeployable, ResolvedElement, ResolvedTerrain, Wire } from '../blueprint/types.ts';
import { MAX_WIRE_LENGTH, MAX_WIRE_POINTS, pathLength, slotInfo, slotsOf } from '../blueprint/io.ts';
import { SPRINKLER_RADIUS, simulate } from '../blueprint/iosim.ts';
import type { SlotRef, V3 } from '../blueprint/io.ts';
import { MOVE_KEYS, applyFlight } from '../blueprint/flight.ts';
import { RaidOverlay } from '../blueprint/raidOverlay.ts';
import type { RaidView } from '../blueprint/raidOverlay.ts';
import { aimDistance, deployPlacement, freePlacement, placementAnchor, placementsNear, rotatable } from '../blueprint/editor.ts';
import { footprint, socketPose } from '../blueprint/geometry.ts';
import { PRIVILEGE_RADIUS, buildings, connectsCupboards, cupboardBlocker, privilegeShells, privilegeZones, privilegedAt } from '../blueprint/privilege.ts';
import type { Buildings, PrivilegeZone } from '../blueprint/privilege.ts';
import { cornerPosts, gableWalls, hipRoofs, triangleRoofFillers } from '../blueprint/conditional.ts';
import { COLLAPSE, computeStability } from '../blueprint/stability.ts';
import { caveView } from '../blueprint/terrain.ts';
import { BALLOON_LIFT, BALLOON_RADIUS, balloonClash, describeBalloonClash } from '../blueprint/airship.ts';
import { DIRECTED_OBJECTS, EDGE_OBJECTS, blockedSails, boatBow, boatGrid, coveredHullSides, isBoatObject, sailWarning } from '../blueprint/boat.ts';
import type { Placement } from '../blueprint/editor.ts';
import RadialMenu, { radialOuter } from './RadialMenu';
import type { RadialMenuItem } from './RadialMenu';
import { t } from '../i18n/index.ts';

export type CameraMode = 'orbit' | 'fly';

export type EditorTool = 'build' | 'deploy' | 'hammer' | 'wire' | 'view';

/** Пункт радиального меню. */
export type RadialItem = RadialMenuItem;

/** Режим стройки: что в руках и куда сообщать о действиях. blueprint = null — пустой участок. */
export interface EditorState {
  tool: EditorTool;
  kind: ElementKind;
  deployKind: DeployableKind;
  blueprint: Blueprint | null;
  /** Пункты радиального меню (правая кнопка) для каждого инструмента. */
  radial: Record<EditorTool, RadialItem[]>;
  onPlace: (kind: ElementKind, attach: Attach) => void;
  /** Первый фундамент на пустом участке. */
  onPlaceFree: (kind: ElementKind, t: Transform) => void;
  onDeploy: (d: Omit<Deployable, 'id'>) => void;
  onRemove: (id: string, deployable: boolean) => void;
  onWire: (w: Omit<Wire, 'id'>) => void;
  onUnwire: (id: string) => void;
  /** Выбор в радиальном меню: блок плана, объект или (киянка) грейд / снос для блока под курсором. */
  onRadial: (tool: EditorTool, itemId: string, targetId: string | null, targetDeployable: boolean) => void;
}

interface RadialState { x: number; y: number; items: RadialItem[]; sel: number; tool: EditorTool; targetId: string | null; targetDeployable: boolean }

interface Viewer3DProps {
  resolved: Resolved | null;
  mode: CameraMode;
  /** Открыть все двери (поверх собственного open у каждой двери). */
  /** Подсветка пути рейда; null — выключена. */
  raid: RaidView | null;
  /** Счётчик запусков воспроизведения рейда: изменение на >0 запускает, 0 — сбрасывает. */
  raidPlay: number;
  /** Ключ чертежа: камера наводится заново только при его смене, а не при каждом пересчёте сцены. */
  frameKey: string;
  /** Режим стройки; null — только просмотр. */
  editor: EditorState | null;
  showSockets?: boolean;
  fov?: number;
  showPrivilege?: boolean;
  showSprinklers?: boolean;
  showCupboard?: boolean;
  water?: boolean;
  sky?: boolean;
}

interface Hit {
  id: string;
  deployable: boolean;
  point: THREE.Vector3;
}

type Pending =
  | { type: 'element'; kind: ElementKind; attach: Attach }
  | { type: 'deploy'; d: Omit<Deployable, 'id'>; t?: { position: [number, number, number]; rotation: number } }
  | { type: 'hammer'; id: string; deployable: boolean }
  | { type: 'free'; kind: ElementKind; t: Transform }
  | null;

type WirePending = { type: 'slot'; ref: SlotRef; wire: string | null } | { type: 'point'; at: V3 } | null;

interface WireDraft {
  from: SlotRef;
  points: V3[];
}

interface SceneRefs {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  fly: PointerLockControls;
  keys: Set<string>;
  clock: THREE.Clock;
  content: THREE.Group;
  doors: THREE.Object3D[];
  doorState: Map<string, boolean>;
  raid: RaidOverlay;
  frame: number;
  ghost: THREE.Group;
  sockets: THREE.Group;
  zones: THREE.Group;
  waterZones: THREE.Group;
  xray: THREE.Group;
  privInfo: Buildings | null;
  privBadge: HTMLDivElement;
  privAt: number;
  socketKey: string;
  raycaster: THREE.Raycaster;
  /** Последняя позиция курсора в NDC (орбита); в полёте — центр экрана. */
  pointer: THREE.Vector2 | null;
  hoverDirty: boolean;
  pending: Pending;
  /** Индекс альтернативного размещения (клавиша R) для текущего хозяина и типа. */
  alt: number;
  altKey: string;
  candCache: Map<string, Placement[]>;
  /** Ключ текущего призрака: пока размещение то же, меш не пересобирается. */
  ghostKey: string;
  /** Стабильность блоков текущей сцены (0..1). */
  stability: Map<string, number>;
  pieces: Map<string, string[]>;
  ghostStab: number;
  shift: boolean;
  /** Подпись в углу сцены: стабильность наведённого блока или призрака. */
  label: HTMLDivElement;
  /** Ключ крепления, показанного в прошлый раз: сокет меняется только на заметно более близкий. */
  lastAttach: string;
  sailWarnKey: string;
  sailWarn: string | null;
  slots: THREE.Group;
  slotsRes: Resolved | null;
  draft: WireDraft | null;
  wirePending: WirePending;
}

// Призраки: только лицевые грани и без записи глубины — полупрозрачные грани одной коробки не
// спорят друг с другом за порядок отрисовки, иначе при движении камеры они мерцают
const GHOST_MAT = new THREE.MeshStandardMaterial({ color: 0x3b9dff, emissive: 0x16589e, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.FrontSide });
const HAMMER_MAT = new THREE.MeshStandardMaterial({ color: 0xffc34d, emissive: 0x9c6a12, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.FrontSide });
const FALL_MAT = new THREE.MeshStandardMaterial({ color: 0xff8a3d, emissive: 0x8a3a10, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.FrontSide });
const BLOCKED_MAT = new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0x8a1010, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.FrontSide });
const SOCKET_MAT = new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
const SOCKET_SEL_MAT = new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });
const SOCKET_EDGE_MAT = new THREE.LineBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.7, depthWrite: false });
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_EDGES = new THREE.EdgesGeometry(UNIT_BOX);

function insidePolygon(poly: [number, number][], x: number, z: number): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % poly.length];
    const c = (x2 - x1) * (z - z1) - (z2 - z1) * (x - x1);
    if (Math.abs(c) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return true;
}

function socketBoxMesh(box: AimBox, selected: boolean): THREE.Object3D {
  const g = new THREE.Group();
  g.matrixAutoUpdate = false;
  const [a, b, c] = box.axes.map(v => new THREE.Vector3(...v));
  g.matrix.makeBasis(a, b, c).scale(new THREE.Vector3(...box.half.map(h => Math.max(h * 2, 0.02)) as [number, number, number])).setPosition(...box.center);
  g.add(new THREE.Mesh(UNIT_BOX, selected ? SOCKET_SEL_MAT : SOCKET_MAT), new THREE.LineSegments(UNIT_EDGES, SOCKET_EDGE_MAT));
  g.traverse(n => { n.raycast = () => {}; n.renderOrder = 2; });
  return g;
}
const GHOST_EDGE = new THREE.LineBasicMaterial({ color: 0xbfe0ff, transparent: true, opacity: 0.9 });
const GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const EYE_HEIGHT = 1.6;
const WATER_Y = -1.5;
const SLOT_PICK = 0.12;
const SLOT_LABELS: Record<string, string> = {
  'Block Passthrough': t('Блокировка'),
  'Branch Out': t('Ответвление'),
  'Close': t('Закрыть'),
  'Combined Power Out': t('Выход'),
  'Decrement Counter': t('Минус'),
  'Electric Output': t('Выход'),
  'Fluid Input': t('Вода'),
  'Fluid Output': t('Вода'),
  'Force Start': t('Пуск'),
  'Force Stop': t('Стоп'),
  'Fully Charged': t('Заряжен'),
  'Has Target': t('Есть цель'),
  'Increment Counter': t('Плюс'),
  'Input A': t('Вход A'),
  'Input B': t('Вход B'),
  'Invert Mode': t('Инверсия'),
  'Inverted Output': t('Инверсный выход'),
  'Low Ammo': t('Мало патронов'),
  'No Ammo': t('Нет патронов'),
  'Open': t('Открыть'),
  'Output': t('Выход'),
  'Passthrough': t('Транзит'),
  'Power In': t('Питание'),
  'Power Out': t('Выход'),
  'Power Out 1': t('Выход 1'),
  'Power Out 2': t('Выход 2'),
  'Power Out 3': t('Выход 3'),
  'Power Output': t('Выход'),
  'Pump Power': t('Питание насоса'),
  'Reset': t('Сброс'),
  'Reset Counter': t('Сброс'),
  'Root Power 1': t('Корень 1'),
  'Root Power 2': t('Корень 2'),
  'Set': t('Установить'),
  'Switch Off': t('Выключить'),
  'Switch On': t('Включить'),
  'Toggle': t('Переключить'),
  'Toggle On': t('Включить'),
  'Water In': t('Вода'),
  'Water In 1': t('Вода 1'),
  'Water In 2': t('Вода 2'),
  'Water In 3': t('Вода 3'),
  'Water Out': t('Вода'),
  'Water Out 1': t('Вода 1'),
  'Water Out 2': t('Вода 2'),
  'Water Out 3': t('Вода 3'),
  'Water Output': t('Вода'),
};
const BOAT_DEPLOY_HINT: Partial<Record<DeployableKind, string>> = {
  'small-engine': t('Мотор — только на корпус, не больше 5 и не в тесноте'),
  'sail': t('Парус — на корпус или пол корабля, не больше 10 и не в тесноте'),
  'steering-wheel': t('Штурвал — на корпус или пол корабля, только один'),
  'cannon': t('Пушка — на корпус или пол корабля, не в тесноте'),
  'anchor': t('Якорь — на корпус или пол со свободным внешним ребром'),
  'plank': t('Доска — на корпус или пол со свободным внешним ребром'),
  'small-ramp': t('Трап — на корпус или пол со свободным внешним ребром'),
  'airship-balloon': t('Шар — на верхний потолок дирижабля, купол не должен задевать блоки и другие шары'),
  'airship-engine': t('Двигатель — на потолок или пол дирижабля, не больше 5 и не в тесноте'),
};
const COLLIDER_MAT = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const XRAY_MAT = new THREE.MeshBasicMaterial({ color: 0x4cff6a, transparent: true, opacity: 0.35, depthTest: false, depthWrite: false });
const FREE_TERRAIN_DEPTH = 2.6;
const SNAP_TERRAIN_DEPTH = 3;

/** Перекрасить построенный объект в призрак: материалы меша и рёбер заменяются, тени выключаются. */
function ghostify(o: THREE.Object3D, mat: THREE.Material): THREE.Object3D {
  o.traverse(n => {
    if ((n as THREE.Mesh).isMesh && n.userData.keepMaterial) { n.renderOrder = 22; return; }
    if ((n as THREE.Mesh).isMesh) { (n as THREE.Mesh).material = mat; n.castShadow = false; n.receiveShadow = false; n.renderOrder = 20; }
    else if ((n as THREE.LineSegments).isLineSegments) { (n as THREE.LineSegments).material = GHOST_EDGE; n.renderOrder = 21; }
  });
  return o;
}

function piecesWith(resolved: Resolved, extra: ResolvedElement): string[] | undefined {
  const m = pieceManifest();
  if (!m) return undefined;
  return activePieces(m, { elements: [...resolved.elements.filter(e => e.id !== extra.id), extra], deployables: [] }, entityMatrix).get(extra.id);
}

const EMPTY: Resolved = { elements: [], deployables: [] };

function buildTerrain(t: ResolvedTerrain): THREE.Object3D | null {
  const model = gameModel(t.kind);
  if (!model) return null;
  model.traverse(n => {
    const mesh = n as THREE.Mesh;
    if (!mesh.isMesh) return;
    let collider = false;
    for (let p: THREE.Object3D | null = n; p; p = p.parent) if (p.name === 'collider') collider = true;
    if (collider) {
      delete (mesh as Partial<THREE.Mesh>).raycast;
      mesh.material = COLLIDER_MAT;
      mesh.visible = false;
      mesh.castShadow = false;
    }
  });
  model.position.set(...t.position);
  model.rotation.set(0, (-t.rotation * Math.PI) / 180, 0);
  model.scale.setScalar(t.scale);
  model.userData.terrain = t.id;
  return model;
}

const SPRINKLER_ZONE_MAT = new THREE.MeshBasicMaterial({ color: 0x3b8fe8, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
const SPRINKLER_BAND_MAT = new THREE.MeshBasicMaterial({ color: 0x3b8fe8, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide });
const SPRINKLER_EDGE_MAT = new THREE.LineBasicMaterial({ color: 0x6fb4ff, transparent: true, opacity: 0.85, depthWrite: false });
const SPRINKLER_DISK = new THREE.CircleGeometry(SPRINKLER_RADIUS, 64).rotateX(-Math.PI / 2);
const SPRINKLER_BAND = new THREE.CylinderGeometry(SPRINKLER_RADIUS, SPRINKLER_RADIUS, 0.5, 64, 1, true).translate(0, 0.25, 0);
const SPRINKLER_RING = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 64 }, (_, i) => new THREE.Vector3(SPRINKLER_RADIUS * Math.cos((i / 64) * Math.PI * 2), 0, SPRINKLER_RADIUS * Math.sin((i / 64) * Math.PI * 2))));

function sprinklerZone(hanging: boolean): THREE.Group {
  const g = new THREE.Group();
  g.position.y = (hanging ? FLOOR_T - 3 : 0) + 0.03;
  for (const m of [new THREE.Mesh(SPRINKLER_DISK, SPRINKLER_ZONE_MAT), new THREE.Mesh(SPRINKLER_BAND, SPRINKLER_BAND_MAT)]) {
    m.userData.keepMaterial = true;
    m.raycast = () => {};
    m.renderOrder = 4;
    g.add(m);
  }
  const ring = new THREE.LineLoop(SPRINKLER_RING, SPRINKLER_EDGE_MAT);
  ring.raycast = () => {};
  ring.renderOrder = 4;
  g.add(ring);
  g.userData.zone = true;
  return g;
}

function zoneMesh(z: PrivilegeZone): THREE.Mesh {
  const data = new Uint8Array(z.nx * z.nz * 4);
  const at = (i: number, k: number) => i >= 0 && k >= 0 && i < z.nx && k < z.nz && z.inside[k * z.nx + i] === 1;
  for (let k = 0; k < z.nz; k++) {
    for (let i = 0; i < z.nx; i++) {
      if (!at(i, k)) continue;
      const edge = !at(i - 1, k) || !at(i + 1, k) || !at(i, k - 1) || !at(i, k + 1);
      data.set([232, 176, 74, edge ? 210 : 46], (k * z.nx + i) * 4);
    }
  }
  const tex = new THREE.DataTexture(data, z.nx, z.nz, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const x1 = z.x0 + z.nx * z.cell, z1 = z.z0 + z.nz * z.cell, y = 0.03;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([z.x0, y, z.z0, x1, y, z.z0, x1, y, z1, z.x0, y, z1], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geo.setIndex([0, 2, 1, 0, 3, 2]);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  mesh.renderOrder = 1;
  mesh.raycast = () => {};
  return mesh;
}

function isTerrain(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.userData.terrain !== undefined) return true;
  return false;
}

function doorOwner(door: THREE.Object3D): THREE.Object3D | null {
  let owner: THREE.Object3D | null = door;
  while (owner && owner.userData.id === undefined) owner = owner.parent;
  return owner;
}

function applyDoorsOpen(s: SceneRefs) {
  for (const door of s.doors) {
    const owner = doorOwner(door);
    const id = owner?.userData.id as string | undefined;
    const own = id !== undefined ? s.doorState.get(id) : undefined;
    setDoorOpen(door, own ?? owner?.userData.open === true);
  }
}

function toggleDoorsOf(s: SceneRefs, id: string): boolean {
  const doors = s.doors.filter(d => doorOwner(d)?.userData.id === id);
  if (!doors.length) return false;
  const open = !(doors[0].userData.door as DoorAnim).target;
  s.doorState.set(id, open);
  for (const d of doors) setDoorOpen(d, open);
  return true;
}

/** Точка в локальных осях элемента (x по нормали, y вверх, z вдоль). */
function lastTurn(res: Resolved, kind: DeployableKind): number {
  const last = [...res.deployables].reverse().find(d => d.kind === kind);
  if (!last) return 0;
  const base = !DIRECTED_OBJECTS.includes(kind) ? res.elements.find(e => e.id === last.parent)?.rotation ?? 0 : kind === 'steering-wheel' ? boatGrid(res) : boatBow(res);
  return ((Math.round((last.rotation - base) / 45) % 8) + 8) % 8;
}

function toLocal(el: ResolvedElement, p: THREE.Vector3): [number, number, number] {
  const a = (-el.rotation * Math.PI) / 180;
  const dx = p.x - el.position[0], dy = p.y - el.position[1], dz = p.z - el.position[2];
  return [dx * Math.cos(a) - dz * Math.sin(a), dy, dx * Math.sin(a) + dz * Math.cos(a)];
}

const Viewer3D: React.FC<Viewer3DProps> = ({ resolved, mode, raid, raidPlay, frameKey, editor, showSockets = false, fov = 75, showPrivilege = false, showSprinklers = true, showCupboard = true, water = false, sky = false }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const refs = useRef<SceneRefs | null>(null);
  const framedKey = useRef<string | null>(null);
  const editorRef = useRef<EditorState | null>(editor);
  const [radial, setRadial] = useState<RadialState | null>(null);
  const radialRef = useRef<RadialState | null>(null);
  const resolvedRef = useRef<Resolved | null>(resolved);
  editorRef.current = editor;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const showSprinklersRef = useRef(showSprinklers);
  showSprinklersRef.current = showSprinklers;
  const showSocketsRef = useRef(showSockets);
  showSocketsRef.current = showSockets;
  resolvedRef.current = resolved;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.shadowMap.enabled = true;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x161412);
    scene.fog = new THREE.Fog(0x161412, 80, 160);

    const camera = new THREE.PerspectiveCamera(fov, host.clientWidth / host.clientHeight, 0.1, 500);
    camera.position.set(6, EYE_HEIGHT, 6);
    camera.lookAt(0, 0, 0);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2;
    controls.maxDistance = 90;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    // правая кнопка — радиальное меню стройки; сдвиг камеры — средней кнопкой
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null as unknown as THREE.MOUSE };

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.45;
    pmrem.dispose();
    scene.add(new THREE.HemisphereLight(0xfff4e0, 0x3a3024, 1.6));
    scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(-14, 24, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.04;
    sun.shadow.camera.left = sun.shadow.camera.bottom = -30;
    sun.shadow.camera.right = sun.shadow.camera.top = 30;
    scene.add(sun);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshStandardMaterial({ color: 0x3a4a2e, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = GROUND_Y;
    ground.receiveShadow = true;
    ground.name = 'ground';
    scene.add(ground);

    const grid = new THREE.GridHelper(60, 20, 0x4a4036, 0x2a241e);
    grid.position.y = GROUND_Y + 0.01;
    grid.name = 'grid';
    scene.add(grid);

    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0x1d4a5c, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.72, depthWrite: false }),
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = WATER_Y;
    sea.receiveShadow = true;
    sea.renderOrder = 10;
    sea.name = 'water';
    sea.visible = false;
    scene.add(sea);

    const world = new THREE.Group();
    world.scale.z = -1;
    scene.add(world);
    const content = new THREE.Group();
    world.add(content);
    const ghost = new THREE.Group();
    world.add(ghost);
    const sockets = new THREE.Group();
    world.add(sockets);
    const zones = new THREE.Group();
    world.add(zones);
    const waterZones = new THREE.Group();
    world.add(waterZones);
    const xray = new THREE.Group();
    world.add(xray);
    const slots = new THREE.Group();
    world.add(slots);
    const label = document.createElement('div');
    label.className = 'viewer3d__label';
    host.appendChild(label);
    const privBadge = document.createElement('div');
    privBadge.className = 'viewer3d__privilege';
    const privIcon = document.createElement('img');
    privIcon.src = '/icons/ui/building-privilege.webp';
    privIcon.alt = '';
    const privText = document.createElement('span');
    privText.textContent = t('Привилегия строительства');
    privBadge.append(privIcon, privText);
    host.appendChild(privBadge);

    const fly = new PointerLockControls(camera, renderer.domElement);
    const keys = new Set<string>();

    const state: SceneRefs = {
      renderer, scene, camera, controls, fly, keys, clock: new THREE.Clock(), content, doors: [], doorState: new Map(),
      raid: new RaidOverlay(content, world), frame: 0, ghost, sockets, zones, waterZones, xray, privInfo: null, privBadge, privAt: 0, socketKey: '', raycaster: new THREE.Raycaster(), pointer: null,
      hoverDirty: false, pending: null, alt: 0, altKey: '', candCache: new Map(), ghostKey: '', lastAttach: '', stability: new Map(), pieces: new Map(), ghostStab: 1, shift: false, label, sailWarnKey: '', sailWarn: null,
      slots, slotsRes: null, draft: null, wirePending: null,
    };
    refs.current = state;

    // --- режим стройки: рейкаст по сцене, призрак, действия
    const pick = (): Hit | null => {
      const ndc = fly.isLocked ? new THREE.Vector2(0, 0) : state.pointer;
      if (!ndc) return null;
      // сцена могла быть только что перестроена: мировые матрицы новых мешей ещё не посчитаны
      world.updateMatrixWorld(true);
      state.raycaster.setFromCamera(ndc, camera);
      const hits = state.raycaster.intersectObjects(content.children, true);
      for (const h of hits) {
        // только поверхности: контурные линии ловят луч в радиусе метра, и прицел прилипал к рёбрам
        if (!(h.object as THREE.Mesh).isMesh) continue;
        if (isTerrain(h.object)) { if (editorRef.current?.tool === 'hammer') return null; continue; }
        let o: THREE.Object3D | null = h.object;
        while (o && o.userData.id === undefined) o = o.parent;
        if (!o || !(o as THREE.Mesh).visible) continue;
        const deployable = o.userData.open !== undefined || !(o.userData.kind in KINDS);
        if (deployable && editorRef.current?.tool === 'deploy') continue;
        return { id: o.userData.id as string, deployable, point: world.worldToLocal(h.point.clone()) };
      }
      return null;
    };

    /** Показать призрак: меш пересобирается только когда сменился ключ размещения. */
    const showGhost = (key: string, pending: Pending, build: () => THREE.Object3D) => {
      state.pending = pending;
      if (state.ghostKey === key) return;
      ghost.clear();
      ghost.add(build());
      state.ghostKey = key;
    };

    const rockDown = (x: number, y: number, z: number, len: number): number | null => {
      const rocks = content.children.filter(c => c.userData.terrain !== undefined);
      if (!rocks.length) return null;
      world.updateMatrixWorld(true);
      const probe = new THREE.Raycaster(world.localToWorld(new THREE.Vector3(x, y, z)), new THREE.Vector3(0, -1, 0), 0, len);
      const hit = probe.intersectObjects(rocks, true)[0];
      return hit ? hit.distance : null;
    };
    const inTerrain = (x: number, y: number, z: number) => y < GROUND_Y + 1e-3 || rockDown(x, y + 3, z, 3) !== null;
    const insideRock = (x: number, y: number, z: number): boolean => {
      const rocks = content.children.filter(c => c.userData.terrain !== undefined);
      if (!rocks.length) return false;
      world.updateMatrixWorld(true);
      const up = new THREE.Vector3(0, 1, 0);
      const hit = new THREE.Raycaster(world.localToWorld(new THREE.Vector3(x, y, z)), up, 0, 500).intersectObjects(rocks, true)[0];
      return !!hit?.face && hit.face.normal.clone().transformDirection(hit.object.matrixWorld).dot(up) > 0;
    };
    const surfaceBelow = (x: number, y: number, z: number): { y: number; rock: boolean } => {
      const d = rockDown(x, y + 0.2, z, y + 0.2 - GROUND_Y);
      return d === null ? { y: GROUND_Y, rock: false } : { y: y + 0.2 - d, rock: true };
    };
    const terrainBlock = (kind: ElementKind, tf: Transform, depth: number): string | null => {
      const poly = footprint(kind, tf);
      const top = tf.position[1];
      if (!poly.every(([x, z]) => inTerrain(x, top - depth, z))) return t('Не в земле: под углами фундамента нет земли или скалы ближе {depth} м', { depth });
      const [cx, , cz] = tf.position;
      const probes: [number, number][] = [[cx, cz], ...poly, ...poly.map((p, i) => { const q = poly[(i + 1) % poly.length]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as [number, number]; })];
      if (probes.every(([x, z]) => top + 0.1 < GROUND_Y + 1e-3 || insideRock(x, top + 0.1, z))) return t('Фундамент целиком в земле или в скале');
      return null;
    };

    let blockKey = '';
    let blockReason: string | null = null;
    const placementBlock = (): string | null => {
      const p = state.pending;
      const res = resolvedRef.current;
      if (!p || !res || p.type === 'hammer') return null;
      const key = JSON.stringify(p) + '|' + res.elements.length + '|' + res.deployables.length + '|' + JSON.stringify(res.terrain ?? []);
      if (key === blockKey) return blockReason;
      blockKey = key;
      blockReason = null;
      if (p.type === 'deploy') {
        if (p.d.kind === 'tool-cupboard' && p.t) {
          const hit = cupboardBlocker(res, p.t);
          if (hit) blockReason = t('Шкаф в зоне привилегии шкафа «{tc}»: {dist} м до его здания, нужно больше {radius} м', { tc: hit.cupboard, dist: hit.distance.toFixed(1), radius: PRIVILEGE_RADIUS });
        }
        return blockReason;
      }
      let el: ResolvedElement | null = null;
      if (p.type === 'free') el = { id: '__ghost__', kind: p.kind, grade: 'twig', ...p.t };
      else {
        const host = res.elements.find(e => e.id === p.attach.to);
        if (host) el = { id: '__ghost__', kind: p.kind, grade: 'twig', ...socketPose(host, p.kind, p.attach) };
      }
      if (el && KINDS[el.kind].isFoundation && !KINDS[el.kind].airship) blockReason = terrainBlock(el.kind, el, p.type === 'free' ? FREE_TERRAIN_DEPTH : SNAP_TERRAIN_DEPTH);
      const tcs = el && !blockReason ? connectsCupboards(res, el) : null;
      if (tcs) blockReason = t('Нельзя соединить два здания со шкафами ({tcs})', { tcs: tcs.join(', ') });
      return blockReason;
    };

    const throughRock = (): boolean => {
      const rocks = content.children.filter(c => c.userData.terrain !== undefined);
      const g = ghost.children[0];
      if (!rocks.length || !g) return false;
      world.updateMatrixWorld(true);
      const inv = g.matrixWorld.clone().invert();
      const box = new THREE.Box3();
      const m = new THREE.Matrix4();
      g.traverse(n => {
        const mesh = n as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.computeBoundingBox();
        box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(m.multiplyMatrices(inv, mesh.matrixWorld)));
      });
      if (box.isEmpty()) return false;
      const eye = state.raycaster.ray.origin.clone();
      const local = state.raycaster.ray.clone().applyMatrix4(inv);
      const p = local.intersectBox(box, new THREE.Vector3()) ?? box.clampPoint(local.origin, new THREE.Vector3());
      const end = p.applyMatrix4(g.matrixWorld);
      const dist = eye.distanceTo(end);
      if (dist < 1e-3) return false;
      const probe = new THREE.Raycaster(eye, end.sub(eye).normalize(), 0, dist);
      return probe.intersectObjects(rocks, true).length > 0;
    };

    /** Точка прицела на земле (плоскость верха фундаментов), когда луч не попал ни в один блок. */
    const aimTarget = (): THREE.Vector3 | null => {
      const ndc = fly.isLocked ? new THREE.Vector2(0, 0) : state.pointer;
      if (!ndc) return null;
      state.raycaster.setFromCamera(ndc, camera);
      const ray = state.raycaster.ray;
      const p = new THREE.Vector3();
      let t = ray.intersectPlane(GROUND_PLANE, p) ? ray.origin.distanceTo(p) : Infinity;
      const rocks = content.children.filter(c => c.userData.terrain !== undefined);
      if (rocks.length) {
        world.updateMatrixWorld(true);
        const h = state.raycaster.intersectObjects(rocks, true)[0];
        if (h && h.distance < t) t = h.distance;
      }
      if (modeRef.current === 'fly') t = Math.min(t, PLACE_DISTANCE);
      return Number.isFinite(t) ? world.worldToLocal(ray.at(t, p)) : null;
    };

    const groundPoint = (): THREE.Vector3 | null => {
      const ndc = fly.isLocked ? new THREE.Vector2(0, 0) : state.pointer;
      if (!ndc) return null;
      state.raycaster.setFromCamera(ndc, camera);
      const p = new THREE.Vector3();
      return state.raycaster.ray.intersectPlane(GROUND_PLANE, p) ? world.worldToLocal(p) : null;
    };

    const boxes = new WeakMap<Placement, AimBox | null>();
    const boxOf = (kind: ElementKind, c: Placement, res: Resolved): AimBox | null => {
      if (boxes.has(c)) return boxes.get(c)!;
      const manifest = pieceManifest();
      const hostEl = res.elements.find(e => e.id === c.attach.to);
      const child: ResolvedElement = { id: '__aim__', kind, grade: 'twig', ...c.transform };
      const hm = hostEl && entityMatrix(hostEl), cm = entityMatrix(child);
      const box = manifest && hostEl && hm && cm && manifest[hostEl.kind] && manifest[kind]
        ? aimBox({ el: hostEl, def: manifest[hostEl.kind], matrix: hm }, { el: child, def: manifest[kind], matrix: cm }) : null;
      if (manifest) boxes.set(c, box);
      return box;
    };
    const aimRay = (): { origin: [number, number, number]; dir: [number, number, number] } => {
      const o = world.worldToLocal(state.raycaster.ray.origin.clone());
      const d = state.raycaster.ray.direction;
      return { origin: [o.x, o.y, o.z], dir: [d.x, d.y, -d.z] };
    };

    const drawSockets = (list: AimBox[], chosen: AimBox | null) => {
      const k = (b: AimBox) => b.center.map(v => v.toFixed(2)).join(',') + '|' + b.axes[2].map(v => v.toFixed(2)).join(',');
      const uniq = new Map(list.map(b => [k(b), b]));
      const key = [...uniq.keys()].sort().join(';') + '#' + (chosen && uniq.size ? k(chosen) : '');
      if (key === state.socketKey) return;
      state.socketKey = key;
      state.sockets.clear();
      const sel = chosen ? k(chosen) : '';
      for (const [bk, b] of uniq) state.sockets.add(socketBoxMesh(b, bk === sel));
    };

    /** Выбрать размещение по прицелу, как в игре: луч против зон выбора сокетов, иначе ближайшее к точке (с гистерезисом и перебором по R). */
    const showPlacement = (ed: EditorState, cands: Placement[], pt: [number, number, number] | null, reach: number) => {
      if (cands.length === 0) return false;
      const res = resolvedRef.current;
      const ray = aimRay();
      const tOf = (c: Placement) => {
        const box = res ? boxOf(ed.kind, c, res) : null;
        const t = box ? rayBox(ray.origin, ray.dir, box) : null;
        return t !== null && t <= reach ? t : Infinity;
      };
      const byRay = cands.map(c => ({ c, t: tOf(c) })).filter(x => x.t < Infinity);
      const tMin = Math.min(...byRay.map(x => x.t));
      const aim = pt ?? (byRay.length ? ray.origin.map((v, i) => v + ray.dir[i] * tMin) as [number, number, number] : null);
      if (!aim) return false;
      const along = Math.hypot(ray.dir[0], ray.dir[2]) || 1;
      const facing = (p: Placement) => {
        const cat = KINDS[ed.kind].category;
        if (!(cat === 'wallType' || (cat === 'ramp' && p.attach.socket === 'top'))) return 0;
        const a = (p.transform.rotation * Math.PI) / 180;
        return (Math.cos(a) * ray.dir[0] + Math.sin(a) * ray.dir[2]) / along;
      };
      const dist = (p: Placement) => aimDistance(ed.kind, p, aim) - 0.5 * facing(p);
      byRay.sort((a, b) => (Math.abs(a.t - b.t) < 0.05 ? dist(a.c) - dist(b.c) : a.t - b.t));
      const sorted = byRay.length ? [...byRay.map(x => x.c), ...cands.filter(c => tOf(c) === Infinity)] : [...cands].sort((a, b) => dist(a) - dist(b));
      if (!byRay.length && !pt) return false;
      let p = sorted[0];
      const prev = sorted.find(c => JSON.stringify(c.attach) === state.lastAttach);
      if (prev) {
        const tp = tOf(prev), t0 = tOf(p);
        const keep = byRay.length ? tp < Infinity && (Math.abs(tp - t0) < 0.05 ? dist(prev) <= dist(p) + 0.4 : tp <= t0 + 0.3) : dist(prev) <= dist(p) + 0.4;
        if (keep) p = prev;
      }
      // R перебирает варианты с тем же якорем (ребром опоры): крыша над зданием или наружу, пол по ту или
      // другую сторону стены, поворот лестницы — а не другие рёбра. Смена якоря сбрасывает перебор.
      const anchor = placementAnchor(ed.kind, p);
      if (state.altKey !== anchor) { state.altKey = anchor; state.alt = 0; }
      const group = sorted.filter(c => placementAnchor(ed.kind, c) === anchor).sort((a, b) => (a.attach.rise ?? 0) - (b.attach.rise ?? 0));
      if (state.alt > 0 && group.length > 1) p = group[state.alt % group.length];
      const attachKey = JSON.stringify(p.attach);
      state.lastAttach = attachKey;
      const el: ResolvedElement = { id: '__ghost__', kind: ed.kind, grade: 'twig', ...p.transform };
      const cur = resolvedRef.current;
      const withGhost = cur ? { ...cur, elements: [...cur.elements, el] } : null;
      const gable = ed.kind === 'wall' && withGhost ? gableWalls(withGhost).get(el.id) : undefined;
      // стабильность призрака: если ниже 5%, блок обрушится сразу после постановки
      const key = `build|${ed.kind}|${attachKey}`;
      if (state.ghostKey !== key && withGhost && ed.blueprint) state.ghostStab = computeStability(withGhost).get(el.id) ?? 1;
      const st = state.ghostStab;
      label.textContent = st < COLLAPSE ? t('Обрушится: стабильность {pct}%', { pct: Math.round(st * 100) }) : t('Стабильность {pct}%', { pct: Math.round(st * 100) });
      if (st < COLLAPSE) label.className = 'viewer3d__label viewer3d__label--bad';
      if (KINDS[ed.kind].category === 'ramp' && p.attach.socket === 'top') label.textContent += p.attach.rise ? t(' · высокий съезд, R — низкий') : t(' · низкий съезд, R — высокий');
      else if (KINDS[ed.kind].isFoundation && group.length > 1) label.textContent += t(' · высота {h} м, R — сменить', { h: p.transform.position[1] });
      drawSockets(showSocketsRef.current && res ? cands.map(c => boxOf(ed.kind, c, res)).filter((b): b is AimBox => !!b) : [], res ? boxOf(ed.kind, p, res) : null);
      showGhost(key, { type: 'element', kind: ed.kind, attach: p.attach }, () => ghostify(buildElement(el, gable, undefined, piecesWith(cur ?? EMPTY, el)), st < COLLAPSE ? FALL_MAT : GHOST_MAT));
      if (st < COLLAPSE) state.pending = null;
      else if (cur && withGhost && KINDS[ed.kind].boat && cur.deployables.some(x => x.kind === 'sail')) {
        if (state.sailWarnKey !== key) { state.sailWarnKey = key; state.sailWarn = sailWarning(cur, withGhost, el.id); }
        if (state.sailWarn) {
          if (ghost.children[0]) ghostify(ghost.children[0], FALL_MAT);
          label.textContent = state.sailWarn;
          label.className = 'viewer3d__label viewer3d__label--bad';
        }
      }
      return true;
    };

    const candidatesOf = (ed: EditorState, res: Resolved, hostId: string, pt: [number, number, number] | null) => {
      const key = `${hostId}|${ed.kind}`;
      let cands = state.candCache.get(key);
      if (!cands) { cands = ed.blueprint ? placementsNear(ed.blueprint, res, ed.kind, hostId, pt ?? res.elements.find(e => e.id === hostId)!.position) : []; state.candCache.set(key, cands); }
      return cands;
    };

    /** Кандидаты от всех блоков рядом с точкой прицела, без дублей по положению: один и тот же сокет
     *  (ребро пола и верх стены под ним) принадлежит нескольким блокам. */
    const candidatesAround = (ed: EditorState, res: Resolved, hostIds: string[], pt: [number, number, number] | null) => {
      const seen = new Set<string>();
      const out: Placement[] = [];
      for (const id of hostIds) for (const c of candidatesOf(ed, res, id, pt)) {
        const k = `${c.transform.position.map(v => v.toFixed(2)).join('|')}|${c.transform.rotation.toFixed(0)}|${c.attach.turns ?? 0}`;
        if (!seen.has(k)) { seen.add(k); out.push(c); }
      }
      return out;
    };

    let slotSim: ReturnType<typeof simulate> | null = null;
    const slotName = (r: SlotRef) => {
      const d = resolvedRef.current?.deployables.find(x => x.id === r.id);
      const s = d && slotInfo(d.kind, r.dir, r.slot);
      const dev = slotSim?.devices.get(r.id);
      const amount = dev ? (r.dir === 'in' ? dev.inputs : dev.outputs)[r.slot] ?? 0 : 0;
      const unit = r.type === 'power' ? t('ед.') : t('воды/с');
      const name = SLOT_LABELS[s?.name ?? ''] ?? s?.name ?? '';
      const dir = r.dir === 'in' ? t('вход') : t('выход');
      return amount > 0 ? t('{name} ({dir}, {amount} {unit})', { name, dir, amount, unit }) : t('{name} ({dir})', { name, dir });
    };
    const wireOf = (res: Resolved, r: SlotRef) => (res.wires ?? []).find(w => (r.dir === 'out' ? w.from : w.to).id === r.id && (r.dir === 'out' ? w.from : w.to).slot === r.slot)?.id ?? null;
    const drawSlots = (res: Resolved) => {
      if (state.slotsRes === res) return;
      state.slotsRes = res;
      slotSim = simulate(res);
      slots.clear();
      for (const d of res.deployables) {
        for (const r of slotsOf(d)) {
          const o = buildSlotHandle(r.pos, r.type, r.dir, wireOf(res, r) !== null);
          o.userData.slot = r;
          slots.add(o);
        }
      }
    };
    const pickSlot = (): SlotRef | null => {
      const ndc = fly.isLocked ? new THREE.Vector2(0, 0) : state.pointer;
      if (!ndc) return null;
      world.updateMatrixWorld(true);
      state.raycaster.setFromCamera(ndc, camera);
      const ray = state.raycaster.ray;
      let best: SlotRef | null = null, bestD = Infinity;
      const p = new THREE.Vector3();
      for (const c of slots.children) {
        c.getWorldPosition(p);
        const along = p.clone().sub(ray.origin).dot(ray.direction);
        if (along <= 0) continue;
        const d = Math.sqrt(ray.distanceSqToPoint(p)) / Math.max(1, along / 6);
        if (d < SLOT_PICK && d < bestD) { bestD = d; best = c.userData.slot as SlotRef; }
      }
      return best;
    };
    const fits = (a: SlotRef, b: SlotRef) => a.id !== b.id && a.dir !== b.dir && a.type === b.type;
    const wireHover = (res: Resolved) => {
      drawSlots(res);
      state.pending = null;
      ghost.clear();
      state.ghostKey = '';
      const draft = state.draft;
      const slot = pickSlot();
      if (!draft) {
        if (!slot) {
          state.wirePending = null;
          label.textContent = t('Провод: выбери выход или вход объекта (жёлтые — электричество, синие — вода)');
          return;
        }
        const busy = wireOf(res, slot);
        state.wirePending = { type: 'slot', ref: slot, wire: busy };
        label.textContent = busy ? t('{slot} · клик — отсоединить провод', { slot: slotName(slot) }) : slot.type === 'power' ? t('{slot} · клик — начать провод', { slot: slotName(slot) }) : t('{slot} · клик — начать шланг', { slot: slotName(slot) });
        return;
      }
      const target = slot && fits(draft.from, slot) && !wireOf(res, slot) ? slot : null;
      const hit = target ? null : pick();
      const end: V3 | null = target ? target.pos : hit ? [hit.point.x, hit.point.y, hit.point.z] : null;
      const path = [draft.from.pos, ...draft.points, ...(end ? [end] : [])];
      const length = pathLength(path);
      const tooLong = length > MAX_WIRE_LENGTH;
      ghost.add(buildWire(path, draft.from.type, tooLong ? 'bad' : 'ghost'));
      const what = draft.from.type === 'power' ? t('Провод') : t('Шланг');
      const tail = t('{len} из {max} м · ПКМ или Esc — отменить, Backspace — убрать точку', { len: length.toFixed(1), max: MAX_WIRE_LENGTH });
      if (tooLong) {
        state.wirePending = null;
        label.textContent = t('{what} длиннее {max} м · {tail}', { what, max: MAX_WIRE_LENGTH, tail });
        label.className = 'viewer3d__label viewer3d__label--bad';
      } else if (target) {
        state.wirePending = { type: 'slot', ref: target, wire: null };
        label.textContent = t('{slot} · клик — подключить · {tail}', { slot: slotName(target), tail });
      } else if (slot) {
        state.wirePending = null;
        label.textContent = t('{slot}: {why} · {tail}', { slot: slotName(slot), why: wireOf(res, slot) ? t('уже занят') : slot.id === draft.from.id ? t('тот же объект') : slot.type !== draft.from.type ? t('другой тип') : draft.from.dir === 'out' ? t('нужен вход') : t('нужен выход'), tail });
        label.className = 'viewer3d__label viewer3d__label--bad';
      } else if (end && draft.points.length < MAX_WIRE_POINTS) {
        state.wirePending = { type: 'point', at: end };
        label.textContent = t('{what}: клик — точка крепления · {tail}', { what, tail });
      } else {
        state.wirePending = null;
        label.textContent = `${what}: ${tail}`;
      }
    };
    const wireAct = () => {
      const ed = editorRef.current;
      const p = state.wirePending;
      if (!ed || !p) return;
      const draft = state.draft;
      if (p.type === 'slot' && !draft) {
        if (p.wire) ed.onUnwire(p.wire);
        else state.draft = { from: p.ref, points: [] };
      } else if (p.type === 'slot' && draft) {
        const [a, b, points] = draft.from.dir === 'out' ? [draft.from, p.ref, draft.points] : [p.ref, draft.from, [...draft.points].reverse()];
        ed.onWire({ kind: a.type, from: { id: a.id, slot: a.slot }, to: { id: b.id, slot: b.slot }, ...(points.length ? { points: points.map(q => q.map(v => Math.round(v * 100) / 100) as V3) } : {}) });
        state.draft = null;
      } else if (p.type === 'point' && draft) {
        state.draft = { ...draft, points: [...draft.points, p.at] };
      }
      state.hoverDirty = true;
    };

    const refreshGhost = () => {
      state.hoverDirty = false;
      const ed = editorRef.current;
      const res = resolvedRef.current;
      const none = () => { ghost.clear(); state.ghostKey = ''; state.pending = null; state.lastAttach = ''; drawSockets([], null); };
      host.dataset.hover = '';
      host.dataset.pending = '';
      label.textContent = '';
      label.className = 'viewer3d__label';
      if (ed?.tool !== 'wire' && slots.children.length) { slots.clear(); state.slotsRes = null; state.draft = null; }
      if (!ed || !res || ed.tool === 'view') return none();
      if (ed.tool === 'wire') { drawSockets([], null); return wireHover(res); }
      const showFree = (kind: ElementKind, at: THREE.Vector3 | null) => {
        if (!at) return none();
        const ray = aimRay();
        const yaw = (Math.atan2(-ray.dir[2], -ray.dir[0]) * 180) / Math.PI + 90 * state.alt;
        const y = Math.max(FOUNDATION_TOP.min, Math.round(at.y * 100) / 100);
        const tf = freePlacement(res, kind, [at.x, y, at.z], yaw);
        if (!tf) return none();
        host.dataset.hover = 'ground';
        drawSockets([], null);
        const below = surfaceBelow(at.x, y, at.z);
        label.textContent = below.rock ? t('Стабильность 100% · верх в {h} м над скалой', { h: (y - below.y).toFixed(2) }) : t('Стабильность 100% · верх в {h} м над землёй', { h: (y - below.y).toFixed(2) });
        showGhost(`free|${kind}`, { type: 'free', kind, t: tf }, () => {
          const el: ResolvedElement = { id: '__ghost__', kind, grade: 'twig', position: [0, 0, 0], rotation: 0, level: 0 };
          return ghostify(buildElement(el, undefined, undefined, piecesWith(EMPTY, el)), GHOST_MAT);
        });
        state.pending = { type: 'free', kind, t: tf };
        const g = ghost.children[0];
        if (g) { g.position.set(...tf.position); g.rotation.set(0, (-tf.rotation * Math.PI) / 180, 0); }
      };
      if (res.elements.length === 0) {
        if (ed.tool !== 'build' || !KINDS[ed.kind].isFoundation) return none();
        return showFree(ed.kind, aimTarget());
      }
      const hit = pick();
      if (ed.tool === 'build' && KINDS[ed.kind].isFoundation) {
        const ground = aimTarget();
        const ray = aimRay();
        const near = ground ?? (hit ? hit.point : null);
        if (!near) return none();
        const hosts = res.elements.filter(e => KINDS[e.kind].isFoundation && Math.hypot(e.position[0] - near.x, e.position[2] - near.z) < 9).map(e => e.id);
        let best: Placement | null = null;
        let bestScore = Infinity;
        for (const c of candidatesAround(ed, res, hosts, [near.x, 0, near.z])) {
          const y = c.transform.position[1];
          if (Math.abs(ray.dir[1]) < 1e-6) continue;
          const tt = (y - ray.origin[1]) / ray.dir[1];
          if (tt <= 0 || (modeRef.current === 'fly' && tt > PLACE_DISTANCE + 1)) continue;
          const px = ray.origin[0] + ray.dir[0] * tt, pz = ray.origin[2] + ray.dir[2] * tt;
          const poly = footprint(ed.kind, c.transform);
          if (!insidePolygon(poly, px, pz)) continue;
          const score = y * 100 + Math.hypot(px - c.transform.position[0], pz - c.transform.position[2]);
          if (score < bestScore) { bestScore = score; best = c; }
        }
        if (best) {
          host.dataset.hover = hit?.id ?? 'ground';
          return showPlacement(ed, [best], [best.transform.position[0], best.transform.position[1], best.transform.position[2]], Infinity) ? undefined : none();
        }
        return showFree(ed.kind, ground);
      }
      // Фундаменты, съезды и ступени ставятся как в игре — прицелом в землю рядом с постройкой: хозяином
      // становится любой фундамент поблизости, а не только тот, в который попал луч
      const ramp = KINDS[ed.kind].category === 'ramp';
      const groundKind = ed.tool === 'build' && (KINDS[ed.kind].isFoundation || ramp);
      if (groundKind) {
        const g = hit && !hit.deployable ? hit.point : groundPoint();
        if (!g) return none();
        const pt: [number, number, number] = [g.x, ramp && hit && !hit.deployable ? g.y : 0, g.z];
        const hosts = res.elements.filter(e => {
          const info = KINDS[e.kind];
          if (!(info.isFoundation || (ramp && (info.category === 'cell' || info.category === 'ramp') && !info.isFrame))) return false;
          return Math.hypot(e.position[0] - pt[0], e.position[2] - pt[2]) < 6 && (!ramp || Math.abs(e.position[1] - pt[1]) < 3.6);
        }).map(e => e.id);
        host.dataset.hover = hit?.id ?? 'ground';
        return showPlacement(ed, candidatesAround(ed, res, hosts, pt), pt, Infinity) ? undefined : none();
      }
      if (!hit && ed.tool === 'build') {
        const ray = aimRay();
        const hosts = res.elements.filter(e => {
          const v = e.position.map((x, i) => x - ray.origin[i]);
          const t = v[0] * ray.dir[0] + v[1] * ray.dir[1] + v[2] * ray.dir[2];
          const d = Math.hypot(v[0] - ray.dir[0] * t, v[1] - ray.dir[1] * t, v[2] - ray.dir[2] * t);
          return t > 0 && d < 4 && KINDS[e.kind].category !== 'stairs';
        }).map(e => e.id);
        return showPlacement(ed, candidatesAround(ed, res, hosts, null), null, 80) ? undefined : none();
      }
      if (!hit) return none();
      // что под курсором и что будет сделано по клику: для тестов и отладки
      host.dataset.hover = hit.id;
      if (ed.tool === 'hammer') {
        const src = content.children.find(c => c.userData.id === hit.id);
        if (!src) return none();
        const st = state.stability.get(hit.id);
        if (st !== undefined) label.textContent = t('{id}: стабильность {pct}%', { id: hit.id, pct: Math.round(st * 100) });
        const mat = HAMMER_MAT;
        return showGhost(`hammer|${hit.id}`, { type: 'hammer', id: hit.id, deployable: hit.deployable }, () => ghostify(
          hit.deployable ? buildDeployable(res.deployables.find(d => d.id === hit.id)!) : buildElement(res.elements.find(e => e.id === hit.id)!, gableWalls(res).get(hit.id), undefined, state.pieces.get(hit.id)), mat));
      }
      if (hit.deployable) return none();
      const hostEl = res.elements.find(e => e.id === hit.id);
      if (!hostEl) return none();
      if (ed.tool === 'build') {
        const pt: [number, number, number] = [hit.point.x, hit.point.y, hit.point.z];
        // хозяева — все блоки рядом с точкой прицела: сокет на ребре пола есть и у стены под ним
        const hosts = res.elements
          .filter(e => KINDS[e.kind].category !== 'stairs' && Math.hypot(e.position[0] - pt[0], e.position[2] - pt[2]) < 3.3 && Math.abs(e.position[1] - pt[1]) < 3.6)
          .map(e => e.id);
        if (!hosts.includes(hit.id)) hosts.unshift(hit.id);
        const hitT = state.raycaster.ray.origin.distanceTo(world.localToWorld(hit.point.clone()));
        const ray = aimRay();
        for (const e of res.elements) {
          if (hosts.includes(e.id) || KINDS[e.kind].category === 'stairs') continue;
          const v = e.position.map((x, i) => x - ray.origin[i]);
          const t = v[0] * ray.dir[0] + v[1] * ray.dir[1] + v[2] * ray.dir[2];
          if (t > 0 && t < hitT + 3 && Math.hypot(v[0] - ray.dir[0] * t, v[1] - ray.dir[1] * t, v[2] - ray.dir[2] * t) < 4) hosts.push(e.id);
        }
        return showPlacement(ed, candidatesAround(ed, res, hosts, pt), pt, hitT + 1.5) ? undefined : none();
      }
      // объект
      const local = toLocal(hostEl, hit.point);
      // шкаф: R поворачивает на 90° (прямо / боком)
      const snap = state.shift && isBoatObject(ed.deployKind) && !EDGE_OBJECTS.includes(ed.deployKind);
      const turn = isHatch(ed.deployKind) ? (HATCH_INFO[ed.deployKind].shape === 'square' ? (state.alt % 4) * 90 : (state.alt % 3) * 120) : ed.deployKind === 'tool-cupboard' ? (state.alt % 4) * 90 : snap && !DIRECTED_OBJECTS.includes(ed.deployKind) ? (state.alt % 4) * 90 : isBoatObject(ed.deployKind) && !EDGE_OBJECTS.includes(ed.deployKind) ? ((lastTurn(res, ed.deployKind) + state.alt) % 8) * 45 : 0;
      const dp = ed.blueprint ? deployPlacement(ed.blueprint, res, ed.deployKind, hit.id, local, turn, snap) : null;
      if (!dp) {
        none();
        if (isBoatObject(ed.deployKind)) {
          const balloon = ed.deployKind === 'airship-balloon';
          const bad: ResolvedDeployable = {
            id: '__ghost__', kind: ed.deployKind, parent: hit.id, hinge: 'left', opens: 'outward', open: false,
            position: balloon ? [hostEl.position[0], hostEl.position[1], hostEl.position[2]] : [hit.point.x, hit.point.y, hit.point.z], rotation: balloon ? 0 : boatBow(res) + turn, level: 0,
          };
          showGhost(`deploy-bad|${ed.deployKind}`, null, () => ghostify(buildDeployable(bad), BLOCKED_MAT));
          state.pending = null;
          const g = ghost.children[0];
          if (g) { g.position.set(...bad.position); g.rotation.y = (-bad.rotation * Math.PI) / 180; }
          const clash = balloon && KINDS[hostEl.kind].boat && KINDS[hostEl.kind].category === 'cell' ? balloonClash(res, hostEl.id) : null;
          label.textContent = clash ? t('Шар сюда нельзя: {why}', { why: describeBalloonClash(clash) }) : BOAT_DEPLOY_HINT[ed.deployKind] ?? t('Сюда нельзя: только на фундамент, корпус или пол и не вплотную к другому объекту');
          label.className = 'viewer3d__label viewer3d__label--bad';
        }
        return;
      }
      const d = { ...dp.deployable };
      // дроп-бокс: R меняет направление передачи
      if (d.kind === 'drop-box' && state.alt % 2 === 1) d.direction = d.direction === 'in' ? 'out' : 'in';
      const rd: ResolvedDeployable = {
        id: '__ghost__', kind: d.kind, parent: hit.id, hinge: d.hinge ?? 'left', opens: d.opens ?? 'outward', open: false,
        direction: d.direction, ...dp.transform,
      };
      // шкаф и дроп-бокс едут за курсором: ключ без смещения, позиция обновляется на месте
      if (d.hanging) rd.hanging = true;
      const follow = d.kind === 'tool-cupboard' || (isBoatObject(d.kind) && !EDGE_OBJECTS.includes(d.kind));
      const posKey = follow ? (d.hanging ? 'hang' : '') : d.kind === 'drop-box' ? `dir:${d.direction}` : JSON.stringify(d);
      showGhost(`deploy|${hit.id}|${d.kind}|${posKey}`, { type: 'deploy', d, t: { position: rd.position, rotation: rd.rotation } }, () => {
        const o = ghostify(buildDeployable(rd), GHOST_MAT);
        if (d.kind === 'sprinkler' && showSprinklersRef.current) o.add(sprinklerZone(d.hanging === true));
        return o;
      });
      if (follow || posKey.startsWith('dir:')) {
        const g = ghost.children[0];
        if (g) { g.position.set(rd.position[0], rd.position[1], rd.position[2]); g.rotation.y = (-rd.rotation * Math.PI) / 180; }
      }
      const warnKey = `dep|${d.kind}|${rd.position.map(v => v.toFixed(2)).join(',')}|${rd.rotation}|${res.deployables.length}|${res.elements.length}`;
      if (state.sailWarnKey !== warnKey) {
        state.sailWarnKey = warnKey;
        state.sailWarn = isBoatObject(d.kind) && (d.kind === 'sail' || res.deployables.some(x => x.kind === 'sail')) ? sailWarning(res, { ...res, deployables: [...res.deployables, rd] }, rd.id) : null;
      }
      const warn = state.sailWarn;
      if (ghost.children[0]) ghostify(ghost.children[0], warn ? FALL_MAT : GHOST_MAT);
      if (warn) {
        label.textContent = warn;
        label.className = 'viewer3d__label viewer3d__label--bad';
      } else if (DIRECTED_OBJECTS.includes(d.kind)) {
        const off = Math.round(((rd.rotation - (d.kind === 'steering-wheel' ? boatGrid(res) : boatBow(res))) % 360 + 360) % 360);
        label.textContent = d.kind === 'steering-wheel'
          ? t('Нос корабля — по синей стрелке · {off}° к сетке корпуса · R — повернуть на 45°', { off })
          : off === 0 ? t('Тяга по синей стрелке · точно по курсу · R — повернуть на 45°') : t('Тяга по синей стрелке · {off}° от курса · R — повернуть на 45°', { off: off > 180 ? 360 - off : off });
      } else if (d.kind === 'airship-balloon') {
        label.textContent = t('Шар: +{lift} кг подъёмной силы · купол {w} м в ширину', { lift: BALLOON_LIFT, w: BALLOON_RADIUS * 2 });
        label.className = 'viewer3d__label';
      } else if (isBoatObject(d.kind) && !EDGE_OBJECTS.includes(d.kind)) {
        label.textContent = snap ? t('Прижат к краю · R — повернуть на 90°') : t('R — повернуть на 45° · Shift — прижать к краю');
        label.className = 'viewer3d__label';
      }
    };

    const refresh = () => {
      refreshGhost();
      const pend = state.pending;
      const reason = pend && pend.type !== 'hammer' ? placementBlock() ?? (throughRock() ? t('Сквозь скалу: из камня должен торчать хоть кусочек блока') : null) : null;
      if (!reason) return;
      if (ghost.children[0]) ghostify(ghost.children[0], BLOCKED_MAT);
      state.ghostKey = '';
      state.pending = null;
      label.textContent = reason;
      label.className = 'viewer3d__label viewer3d__label--bad';
    };

    const act = (button: number) => {
      const ed = editorRef.current;
      if (!ed || button !== 0) return;
      if (state.hoverDirty) refresh();
      if (ed.tool === 'wire') return wireAct();
      const hit = pick();
      const p = state.pending;
      if (hit && (hit.deployable || !p) && toggleDoorsOf(state, hit.id)) return;
      if (!p) return;
      if (p.type === 'element') ed.onPlace(p.kind, p.attach);
      else if (p.type === 'free') ed.onPlaceFree(p.kind, p.t);
      else if (p.type === 'deploy') ed.onDeploy(p.d);
      state.candCache.clear();
      state.hoverDirty = true;
    };

    const down = { x: 0, y: 0, button: -1 };
    // Радиальное меню: правая кнопка зажата — меню вокруг курсора, выбор по направлению, отпускание — применить
    const openRadial = (x: number, y: number) => {
      const ed = editorRef.current;
      if (!ed) return;
      if (ed.tool === 'view') return;
      if (ed.tool === 'wire') { state.draft = null; state.hoverDirty = true; return; }
      if (ed.tool === 'hammer') { refresh(); if (state.pending?.type !== 'hammer') return; }
      const p = state.pending;
      const target = p?.type === 'hammer' && !p.deployable ? ed.blueprint?.elements.find(e => e.id === p.id) : undefined;
      const items = ed.radial[ed.tool].filter(it => it.id !== 'rotate' || (target && rotatable(target.kind)));
      const r: RadialState = { x, y, items, sel: -1, tool: ed.tool, targetId: p?.type === 'hammer' ? p.id : null, targetDeployable: p?.type === 'hammer' ? p.deployable : false };
      radialRef.current = r; setRadial(r);
      fly.pointerSpeed = 0;
    };
    const moveRadial = (dx: number, dy: number) => {
      const r = radialRef.current;
      if (!r) return;
      const d = Math.hypot(dx, dy);
      let sel = -1;
      if (d > 24) {
        const n = r.items.length;
        const a = (Math.atan2(dx, -dy) + 2 * Math.PI) % (2 * Math.PI); // 0 — вверх, по часовой
        sel = Math.round(a / ((2 * Math.PI) / n)) % n;
      }
      if (sel !== r.sel) { const next = { ...r, sel }; radialRef.current = next; setRadial(next); }
    };
    const radialDelta = { x: 0, y: 0 };
    const RADIAL_REACH = 90;
    const radialMove = (mx: number, my: number) => {
      radialDelta.x += mx; radialDelta.y += my;
      const d = Math.hypot(radialDelta.x, radialDelta.y);
      if (d > RADIAL_REACH) { radialDelta.x *= RADIAL_REACH / d; radialDelta.y *= RADIAL_REACH / d; }
      moveRadial(radialDelta.x, radialDelta.y);
    };
    let radialPointer = -1;
    const closeRadial = () => {
      const r = radialRef.current;
      radialRef.current = null; setRadial(null);
      fly.pointerSpeed = 1;
      if (radialPointer >= 0 && renderer.domElement.hasPointerCapture(radialPointer)) renderer.domElement.releasePointerCapture(radialPointer);
      radialPointer = -1;
      renderer.domElement.style.cursor = editorRef.current ? 'crosshair' : '';
      const ed = editorRef.current;
      if (r && ed && r.sel >= 0) ed.onRadial(r.tool, r.items[r.sel].id, r.targetId, r.targetDeployable);
      state.candCache.clear();
      state.hoverDirty = true;
    };
    const onLockedMove = (e: MouseEvent) => {
      if (!fly.isLocked || !radialRef.current) return;
      radialMove(e.movementX, e.movementY);
    };
    document.addEventListener('mousemove', onLockedMove);
    const onPointerMove = (e: PointerEvent) => {
      if (fly.isLocked) return;
      if (radialRef.current) { radialMove(e.movementX, e.movementY); return; }
      const r = renderer.domElement.getBoundingClientRect();
      state.pointer = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      state.hoverDirty = true;
    };
    const onPointerDown = (e: PointerEvent) => {
      down.x = e.clientX; down.y = e.clientY; down.button = e.button;
      if (e.button === 2 && editorRef.current) {
        const r = host.getBoundingClientRect();
        radialDelta.x = 0; radialDelta.y = 0;
        if (fly.isLocked) openRadial(r.width / 2, r.height / 2);
        else openRadial(e.clientX - r.left, e.clientY - r.top);
        if (radialRef.current && !fly.isLocked) {
          renderer.domElement.setPointerCapture(e.pointerId);
          radialPointer = e.pointerId;
          renderer.domElement.style.cursor = 'none';
        }
        return;
      }
      // в полёте курсор захвачен: действие сразу, прицел в центре
      if (fly.isLocked && editorRef.current) { refresh(); act(e.button); }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 2 && radialRef.current) { closeRadial(); return; }
      if (fly.isLocked || !editorRef.current || e.button !== down.button) return;
      // клик без перетаскивания: орбита крутится перетаскиванием, клик — действие
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      act(e.button);
    };
    const dropRadial = () => { if (radialRef.current) { const r = radialRef.current; radialRef.current = { ...r, sel: -1 }; closeRadial(); } };
    const onWindowUp = (e: MouseEvent) => { if (e.button === 2 && radialRef.current) closeRadial(); };
    window.addEventListener('blur', dropRadial);
    window.addEventListener('mouseup', onWindowUp, true);
    renderer.domElement.addEventListener('pointercancel', dropRadial);
    renderer.domElement.addEventListener('lostpointercapture', () => { if (radialPointer >= 0) closeRadial(); });
    fly.addEventListener('unlock', dropRadial);
    const onContextMenu = (e: Event) => { if (editorRef.current) e.preventDefault(); };
    const onLeave = () => { if (!fly.isLocked) { state.pointer = null; state.hoverDirty = true; } };
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onLeave);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && !state.shift) { state.shift = true; state.hoverDirty = true; }
      if (document.querySelector('dialog[open]')) return;
      if (editorRef.current && !(e.target instanceof HTMLInputElement)) {
        // киянка: R — снести блок под прицелом; в остальных инструментах R — другой вариант
        if (e.code === 'KeyR' && editorRef.current.tool === 'hammer') {
          const p = state.pending;
          if (p && p.type === 'hammer') { editorRef.current.onRemove(p.id, p.deployable); state.candCache.clear(); state.hoverDirty = true; }
          e.preventDefault();
          return;
        }
        if (editorRef.current.tool === 'wire' && state.draft && (e.code === 'Escape' || e.code === 'Backspace')) {
          state.draft = e.code === 'Escape' || !state.draft.points.length ? null : { ...state.draft, points: state.draft.points.slice(0, -1) };
          state.hoverDirty = true;
          e.preventDefault();
          return;
        }
        if (e.code === 'KeyR') { state.alt++; state.hoverDirty = true; e.preventDefault(); return; }
        if (e.code === 'Delete' || e.code === 'Backspace') {
          const p = state.pending;
          if (p && p.type === 'hammer') { editorRef.current.onRemove(p.id, p.deployable); state.candCache.clear(); state.hoverDirty = true; }
          e.preventDefault();
          return;
        }
      }
      if (!fly.isLocked || !MOVE_KEYS.has(e.code)) return;
      keys.add(e.code);
      e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
      if (e.key === 'Shift') { state.shift = false; state.hoverDirty = true; }
    };
    const onUnlock = () => keys.clear();
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    fly.addEventListener('unlock', onUnlock);

    let lastCam = new THREE.Vector3();
    let lastQuat = new THREE.Quaternion();
    const tick = () => {
      const dt = Math.min(state.clock.getDelta(), 0.1);
      if (fly.isLocked) applyFlight(camera, keys, dt);
      else if (controls.enabled) controls.update();
      animateDoors(state.doors, dt);
      const now = performance.now();
      if (now - state.privAt > 200) {
        state.privAt = now;
        let inside = false;
        if (state.privInfo) {
          const at = world.worldToLocal((modeRef.current === 'fly' ? camera.position : controls.target).clone());
          inside = privilegedAt(state.privInfo, [at.x, at.y, at.z]) !== null;
        }
        privBadge.classList.toggle('viewer3d__privilege--on', inside);
      }
      state.raid.tick(performance.now());
      // в полёте прицел в центре: призрак обновляется, когда камера сдвинулась
      if (editorRef.current && fly.isLocked && (!camera.position.equals(lastCam) || !camera.quaternion.equals(lastQuat))) {
        lastCam = camera.position.clone(); lastQuat = camera.quaternion.clone(); state.hoverDirty = true;
      }
      if (state.hoverDirty) {
        refresh();
        const p = state.pending;
        host.dataset.pending = p ? `${p.type}:${p.type === 'hammer' ? p.id : p.type === 'element' ? JSON.stringify(p.attach) : p.type === 'free' ? p.kind + JSON.stringify(p.t.position) : p.d.kind + (p.d.offset ? JSON.stringify(p.d.offset) : '') + (p.d.rotation ? `@${p.d.rotation}` : '')}` : '';
      }
      renderer.render(scene, camera);
      state.frame = requestAnimationFrame(tick);
    };
    tick();

    const ro = new ResizeObserver(() => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    ro.observe(host);

    return () => {
      ro.disconnect();
      cancelAnimationFrame(state.frame);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('mousemove', onLockedMove);
      window.removeEventListener('blur', dropRadial);
      window.removeEventListener('mouseup', onWindowUp, true);
      fly.removeEventListener('unlock', dropRadial);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      fly.removeEventListener('unlock', onUnlock);
      if (fly.isLocked) fly.unlock();
      fly.dispose();
      controls.dispose();
      renderer.dispose();
      host.removeChild(renderer.domElement);
      refs.current = null;
    };
  }, []);

  // Переключение режима камеры: орбита ↔ полёт (захват мыши по клику на сцену)
  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    if (mode === 'fly') {
      s.controls.enabled = false;
      const lock = () => { if (!s.fly.isLocked) s.fly.lock(); };
      s.renderer.domElement.addEventListener('click', lock);
      return () => {
        s.renderer.domElement.removeEventListener('click', lock);
        if (s.fly.isLocked) s.fly.unlock();
      };
    }
    // Возврат к орбите: цель — точка в 10 м по направлению взгляда
    const dir = s.camera.getWorldDirection(new THREE.Vector3());
    s.controls.target.copy(s.camera.position).addScaledVector(dir, 10);
    s.controls.enabled = true;
    s.controls.update();
    return undefined;
  }, [mode]);

  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    s.scene.getObjectByName('ground')!.visible = !water && !sky;
    s.scene.getObjectByName('grid')!.visible = !water;
    s.scene.getObjectByName('water')!.visible = water;
    const bg = sky ? 0x24384d : water ? 0x1b2630 : 0x161412;
    (s.scene.background as THREE.Color).set(bg);
    s.scene.fog?.color.set(bg);
  }, [water, sky]);

  const [modelsVersion, setModelsVersion] = useState(0);
  useEffect(() => onModelLoaded(() => setModelsVersion(v => v + 1)), []);

  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    s.raid.clear();
    s.content.clear();
    s.ghost.clear();
    s.ghostKey = '';
    s.candCache.clear();
    s.hoverDirty = true;
    if (!resolved) return;

    if (framedKey.current !== frameKey) s.doorState.clear();
    s.stability = computeStability(resolved);
    const gables = gableWalls(resolved);
    const hips = hipRoofs(resolved);
    const manifest = pieceManifest();
    s.pieces = manifest ? activePieces(manifest, resolved, entityMatrix) : new Map();
    const hullSides = coveredHullSides(resolved);
    for (const el of resolved.elements) s.content.add(buildElement(el, gables.get(el.id), hips.get(el.id), s.pieces.get(el.id), hullSides.get(el.id)));
    // угловые стойки стен: без id, клик проходит сквозь них к стенам
    if (!manifest) for (const post of cornerPosts(resolved)) { const o = buildCornerPost(post); o.traverse(n => { n.raycast = () => {}; }); s.content.add(o); }
    // вставки между треугольными крышами в ряд — часть крыши-владельца (киянка бьёт по ней)
    for (const f of triangleRoofFillers(resolved)) { const o = buildElement(f.el); o.userData.id = f.owner; s.content.add(o); }
    const blocked = blockedSails(resolved);
    for (const d of resolved.deployables) s.content.add(buildDeployable(d, blocked.has(d.id)));
    const sim = resolved.wires?.length ? simulate(resolved) : null;
    const gravityBad = new Set(sim?.gravity.map(g => g.wire));
    for (const w of resolved.wires ?? []) {
      const o = buildWire(w.path, w.kind, w.length > MAX_WIRE_LENGTH || gravityBad.has(w.id) ? 'bad' : (sim?.wires.get(w.id) ?? 0) > 0 ? 'ok' : 'off');
      o.traverse(n => { n.raycast = () => {}; });
      s.content.add(o);
    }
    s.xray.clear();
    const cupboards = resolved.deployables.filter(d => d.kind === 'tool-cupboard');
    s.privInfo = cupboards.length ? buildings(resolved) : null;
    s.privAt = 0;
    for (const d of cupboards) {
      const o = buildDeployable(d);
      o.traverse(n => {
        n.raycast = () => {};
        const mesh = n as THREE.Mesh;
        if (!mesh.isMesh) { if ((n as THREE.LineSegments).isLineSegments) n.visible = false; return; }
        mesh.material = XRAY_MAT;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 40;
      });
      s.xray.add(o);
    }
    for (const t of resolved.terrain ?? []) { const o = buildTerrain(t); if (o) s.content.add(o); }
    s.doors = collectDoors(s.content);
    applyDoorsOpen(s);
    s.raid.apply(raid);

    // Смена материала или дверей перестраивает меши, но камеру не трогает
    if (framedKey.current === frameKey) return;
    const bounds = new THREE.Box3().setFromObject(s.content);
    if (bounds.isEmpty() && resolved.terrain?.length) return;
    framedKey.current = frameKey;
    if (bounds.isEmpty()) return;
    const v = resolved.elements.length === 0 && resolved.terrain?.length ? caveView(resolved.terrain[0], EYE_HEIGHT) : null;
    if (v) {
      s.camera.position.set(v.eye[0], v.eye[1], -v.eye[2]);
      s.controls.target.set(v.target[0], v.target[1], -v.target[2]);
      s.camera.lookAt(s.controls.target);
      s.controls.update();
      return;
    }
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3()).length();
    s.controls.target.copy(center);
    const dist = Math.max(8, size * 1.1);
    // Камера смотрит со стороны первой двери, иначе первого проёма или окна (3/4-ракурс), иначе — с фиксированного угла
    const door = resolved.deployables.find(d => d.kind !== 'tool-cupboard' && !isBoatObject(d.kind));
    const opening = resolved.elements.find(e => KINDS[e.kind].opening || e.kind === 'window-frame');
    const facing = door?.rotation ?? opening?.rotation;
    const az = ((facing !== undefined ? facing + 35 : 135) * Math.PI) / 180;
    s.camera.position.set(
      center.x + dist * 0.8 * Math.cos(az),
      center.y + dist * 0.6,
      center.z - dist * 0.8 * Math.sin(az),
    );
    s.controls.update();
  }, [resolved, modelsVersion]);

  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    for (const c of s.zones.children) {
      const m = c as THREE.Mesh;
      m.geometry.dispose();
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    s.zones.clear();
    if (!showPrivilege || !resolved || !resolved.deployables.some(d => d.kind === 'tool-cupboard')) return;
    const timer = setTimeout(() => {
      for (const z of privilegeZones(resolved)) s.zones.add(zoneMesh(z));
      for (const sh of privilegeShells(resolved)) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(sh.positions, 3));
        geo.setIndex(new THREE.BufferAttribute(sh.indices, 1));
        geo.computeVertexNormals();
        const shell = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x404040, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide }));
        shell.renderOrder = 3;
        shell.raycast = () => {};
        s.zones.add(shell);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [resolved, showPrivilege]);

  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    s.waterZones.clear();
    s.ghostKey = '';
    s.hoverDirty = true;
    if (!showSprinklers || !resolved) return;
    for (const d of resolved.deployables) {
      if (d.kind !== 'sprinkler') continue;
      const z = sprinklerZone(d.hanging === true);
      z.position.x = d.position[0];
      z.position.z = d.position[2];
      z.position.y += d.position[1];
      s.waterZones.add(z);
    }
  }, [resolved, showSprinklers]);

  useEffect(() => {
    const s = refs.current;
    if (s) s.xray.visible = showCupboard;
  }, [showCupboard]);

  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    s.camera.fov = fov;
    s.camera.updateProjectionMatrix();
    s.hoverDirty = true;
  }, [fov]);

  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    s.socketKey = '';
    if (!showSockets) s.sockets.clear();
    s.hoverDirty = true;
  }, [showSockets]);

  // Смена инструмента или типа — призрак пересчитывается
  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    s.candCache.clear();
    s.alt = 0;
    s.hoverDirty = true;
    s.ghostKey = '';
    if (!editor) { s.ghost.clear(); s.pending = null; }
    s.renderer.domElement.style.cursor = editor ? 'crosshair' : '';
  }, [editor]);

  // Подсветка рейда: материалы и оверлей, без перестройки сцены и камеры
  useEffect(() => {
    const s = refs.current;
    if (s) s.raid.apply(raid);
  }, [raid]);

  useEffect(() => {
    const s = refs.current;
    if (!s) return;
    if (raidPlay > 0) s.raid.start(performance.now());
    else s.raid.stop();
  }, [raidPlay]);

  const outer = radialOuter(radial?.items.length ?? 0);
  // меню целиком внутри сцены: центр сдвигается от краёв
  const hostW = hostRef.current?.clientWidth ?? 0, hostH = hostRef.current?.clientHeight ?? 0;
  const pad = outer + 8;
  const rx = radial ? Math.min(Math.max(radial.x, pad), Math.max(pad, hostW - pad)) : 0;
  const ry = radial ? Math.min(Math.max(radial.y, pad), Math.max(pad, hostH - pad)) : 0;
  return (
    <>
      <div className={`viewer3d${editor && mode === 'fly' ? ' viewer3d--aim' : ''}`} ref={hostRef} />
      {radial && <RadialMenu x={rx} y={ry} items={radial.items} sel={radial.sel} outer={outer} title={radial.tool === 'hammer' ? t('Выбери действие') : t('Выбери')} />}
    </>
  );
};

export default Viewer3D;
