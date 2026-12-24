import { KINDS, apothem, cellVertices, wallHeight } from './catalog.ts';
import {
  BOAT_BLOCKS, BOAT_RES_KEYS, DECK_GROUPS, ENGINE_FUEL_PER_SEC, ENGINE_REVERSE, ENGINE_THRUST, MAX_BLOCKS, MAX_DEPLOYABLES, OBJECT_LIMIT,
  blockCost, boatCenter, dragFor, objectCost, outline, run, yawInertia, zero,
} from './boat.ts';
import type { BoatRes, Check, Run } from './boat.ts';
import type { Blueprint, DeployableKind, ElementKind, Resolved, ResolvedElement } from './types.ts';

export const AIRSHIP_TAG = 'airship';

export function isAirshipScheme(bp: Pick<Blueprint, 'meta'> | null | undefined): boolean {
  return !!bp?.meta.tags?.includes(AIRSHIP_TAG);
}

export const AIRSHIP_PLAN: { group: string; kinds: ElementKind[] }[] = [
  { group: 'Основа', kinds: ['airship-floor', 'airship-floor-triangle'] },
  { group: 'Полы', kinds: ['boat-floor', 'boat-floor-triangle', 'boat-floor-frame', 'boat-floor-frame-triangle'] },
  { group: 'Стены', kinds: ['boat-wall', 'boat-doorway', 'boat-window', 'boat-low-wall', 'boat-low-wall-barrier', 'boat-low-wall-cannon'] },
  { group: 'Лестницы', kinds: ['boat-stairs'] },
];

export const AIRSHIP_FLIGHT: DeployableKind[] = ['airship-balloon', 'airship-engine', 'steering-wheel', 'cannon'];

export const AIRSHIP_DEPLOY_GROUPS: { group: string; kinds: DeployableKind[] }[] = [
  { group: 'Полёт', kinds: AIRSHIP_FLIGHT },
  ...DECK_GROUPS.slice(1),
];

export const AIRSHIP_DEPLOY_PLAN = AIRSHIP_DEPLOY_GROUPS.slice(0, 1);

export const BALLOON_LIFT = 3500;
export const BALLOON_GAP = 1;
export const BALLOON_MODEL_BOTTOM = 4.86;
export const BALLOON_HEIGHT = 17.8;
export const BALLOON_RADIUS = 7.18;
export const AIR_VELOCITY_MAX = 10;
export const AIR_MAX_ACCEL = 4;
export const AIR_MIN_MASS = 500;

const PROFILE: [number, number][] = [
  [0, 1.45], [1.2, 2.6], [3.2, 4.1], [4.2, 5.9], [5.2, 6.45], [6.2, 6.75], [7.2, 6.95], [8.2, 7.1], [9.6, 7.18],
  [11.2, 7.1], [12.2, 6.9], [13.2, 6.65], [14.2, 6], [15.2, 5.1], [16.2, 4.55], [17.2, 2.1], [17.8, 0],
];

export function envelopeProfile(): [number, number][] {
  return PROFILE;
}

export function envelopeRadius(t: number): number {
  if (t < 0 || t > BALLOON_HEIGHT) return 0;
  for (let i = 1; i < PROFILE.length; i++) {
    const [t1, r1] = PROFILE[i];
    if (t <= t1) {
      const [t0, r0] = PROFILE[i - 1];
      return r0 + ((r1 - r0) * (t - t0)) / (t1 - t0);
    }
  }
  return 0;
}

type V3 = [number, number, number];

export function balloonBase(host: ResolvedElement): V3 {
  return [host.position[0], host.position[1] + BALLOON_GAP, host.position[2]];
}

export function insideEnvelope(base: V3, p: V3, margin = 0): boolean {
  const r = envelopeRadius(p[1] - base[1]);
  return r > 0 && Math.hypot(p[0] - base[0], p[2] - base[2]) < r - margin;
}

export function envelopesClash(a: V3, b: V3): boolean {
  const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
  if (d >= 2 * BALLOON_RADIUS) return false;
  const dy = b[1] - a[1];
  for (let t = 0; t <= BALLOON_HEIGHT; t += 0.1) {
    const r2 = envelopeRadius(t - dy);
    if (r2 > 0 && envelopeRadius(t) + r2 > d + 1e-6) return true;
  }
  return false;
}

function probePoints(e: ResolvedElement): V3[] {
  const info = KINDS[e.kind];
  const [x, y, z] = e.position;
  const a = (e.rotation * Math.PI) / 180;
  const at = (lx: number, ly: number, lz: number): V3 => [x + lx * Math.cos(a) - lz * Math.sin(a), y + ly, z + lx * Math.sin(a) + lz * Math.cos(a)];
  if (info.category === 'cell') return [[x, y, z], ...cellVertices(info.shape ?? 'square').map(([vx, vz]) => at(vx, 0, vz))];
  if (info.category === 'wallType') {
    const h = wallHeight(e.kind);
    return [at(0, 0, -1.5), at(0, 0, 1.5), at(0, h, -1.5), at(0, h, 1.5), at(0, h, 0), at(0, h / 2, 0)];
  }
  return [at(0, 0, 0), at(0, 3, 0), at(1.5, 1.5, 0), at(-1.5, 1.5, 0)];
}

function standsOn(e: ResolvedElement, host: ResolvedElement): boolean {
  if (e.id === host.id || Math.abs(e.position[1] - host.position[1]) > 0.05) return false;
  const cat = KINDS[e.kind].category;
  if (cat !== 'wallType' && cat !== 'stairs') return false;
  return Math.hypot(e.position[0] - host.position[0], e.position[2] - host.position[2]) <= apothem(KINDS[host.kind].shape ?? 'square') + 0.05;
}

export interface BalloonClash {
  by: string;
  reason: 'top' | 'block' | 'balloon';
}

export function balloonClash(resolved: Resolved, hostId: string, selfId?: string): BalloonClash | null {
  const host = resolved.elements.find(e => e.id === hostId);
  if (!host) return null;
  const top = resolved.elements.find(e => standsOn(e, host));
  if (top) return { by: top.id, reason: 'top' };
  const base = balloonBase(host);
  const block = resolved.elements.find(e => e.id !== host.id && probePoints(e).some(p => insideEnvelope(base, p, 0.05)));
  if (block) return { by: block.id, reason: 'block' };
  for (const d of resolved.deployables) {
    if (d.kind !== 'airship-balloon' || d.id === selfId || d.parent === hostId) continue;
    const other = resolved.elements.find(e => e.id === d.parent);
    if (other && envelopesClash(base, balloonBase(other))) return { by: d.id, reason: 'balloon' };
  }
  return null;
}

const named = (id: string) => (id === '__ghost__' ? 'новый шар' : `«${id}»`);

export function describeBalloonClash(c: BalloonClash): string {
  if (c.reason === 'top') return `на потолке стоит ${named(c.by)}: шар крепится только к верхнему потолку`;
  if (c.reason === 'block') return `купол задевает блок ${named(c.by)}`;
  return `купол пересекается с шаром ${named(c.by)}`;
}

function frontWidth(cells: ResolvedElement[], balloons: V3[], heading: number): number {
  const a = (heading * Math.PI) / 180;
  const px = -Math.sin(a), pz = Math.cos(a);
  const spans: [number, number][] = [];
  for (const c of cells) {
    const s = outline(c).map(([x, z]) => x * px + z * pz);
    spans.push([Math.min(...s), Math.max(...s)]);
  }
  for (const b of balloons) {
    const s = b[0] * px + b[2] * pz;
    spans.push([s - BALLOON_RADIUS, s + BALLOON_RADIUS]);
  }
  spans.sort((u, v) => u[0] - v[0]);
  if (!spans.length) return 0;
  let sum = 0, [lo, hi] = spans[0];
  for (const [u, v] of spans.slice(1)) {
    if (u > hi) { sum += hi - lo; lo = u; hi = v; } else hi = Math.max(hi, v);
  }
  return sum + hi - lo;
}


export interface AirshipStats {
  blocks: number;
  bases: number;
  objects: number;
  balloons: number;
  engines: number;
  weight: number;
  lift: number;
  spare: number;
  health: number;
  forward: number;
  width: number;
  drag: number;
  ahead: Run | null;
  reverse: Run | null;
  fuelPerMinute: number;
  build: BoatRes;
  checks: Check[];
  clashes: Map<string, BalloonClash>;
}

const add = (a: BoatRes, b: Partial<BoatRes>) => { for (const k of BOAT_RES_KEYS) a[k] += b[k] ?? 0; };

function connected(elements: ResolvedElement[]): boolean {
  if (elements.length <= 1) return true;
  const key = (p: V3) => p.map(v => Math.round(v * 20)).join('|');
  const pts = elements.map(e => {
    const info = KINDS[e.kind];
    const out = new Set<string>([key(e.position)]);
    if (info.category === 'cell') {
      const a = (e.rotation * Math.PI) / 180;
      const vs = cellVertices(info.shape ?? 'square').map(([x, z]): V3 => [e.position[0] + x * Math.cos(a) - z * Math.sin(a), e.position[1], e.position[2] + x * Math.sin(a) + z * Math.cos(a)]);
      vs.forEach((v, i) => { const w = vs[(i + 1) % vs.length]; out.add(key([(v[0] + w[0]) / 2, v[1], (v[2] + w[2]) / 2])); });
    } else if (info.category === 'wallType') {
      out.add(key([e.position[0], e.position[1] + wallHeight(e.kind), e.position[2]]));
    }
    return [...out];
  });
  const owners = new Map<string, number[]>();
  pts.forEach((ps, i) => ps.forEach(p => owners.set(p, [...(owners.get(p) ?? []), i])));
  const seen = new Set([0]);
  const stack = [0];
  while (stack.length) {
    const i = stack.pop()!;
    for (const p of pts[i]) for (const j of owners.get(p) ?? []) if (!seen.has(j)) { seen.add(j); stack.push(j); }
  }
  return seen.size === elements.length;
}

export function airshipStats(resolved: Resolved): AirshipStats {
  const blocks = resolved.elements.filter(e => KINDS[e.kind].boat);
  const bases = blocks.filter(e => KINDS[e.kind].airship);
  const cells = blocks.filter(e => KINDS[e.kind].category === 'cell');
  const objects = resolved.deployables;
  const count = (k: DeployableKind) => objects.filter(d => d.kind === k).length;
  const balloonList = objects.filter(d => d.kind === 'airship-balloon');
  const balloons = balloonList.length, engines = count('airship-engine'), wheels = count('steering-wheel');
  const weight = blocks.reduce((t, e) => t + (BOAT_BLOCKS[e.kind]?.mass ?? 0), 0);
  const lift = balloons * BALLOON_LIFT;
  const health = blocks.reduce((t, e) => t + (BOAT_BLOCKS[e.kind]?.health ?? 0), 0);
  const forward = objects.find(d => d.kind === 'steering-wheel')?.rotation ?? 0;
  const clashes = new Map<string, BalloonClash>();
  const bases3: V3[] = [];
  for (const d of balloonList) {
    const host = resolved.elements.find(e => e.id === d.parent);
    if (host) bases3.push(balloonBase(host));
    const c = balloonClash(resolved, d.parent, d.id);
    if (c) clashes.set(d.id, c);
  }
  const width = frontWidth(cells, bases3, forward);
  const drag = dragFor(width);
  const mass = Math.max(weight, AIR_MIN_MASS);
  const center = boatCenter(blocks, forward);
  const body = { hulls: cells, forward, mass, center, inertia: yawInertia(blocks, center, mass) };
  const fix = (r: Run | null): Run | null => {
    if (!r) return r;
    const accel = Math.min(r.force / mass, AIR_MAX_ACCEL);
    return { ...r, width, drag, accel, speed: Math.min(accel / drag, AIR_VELOCITY_MAX) };
  };
  const ahead = fix(run(objects, d => (d.kind === 'airship-engine' ? ENGINE_THRUST : 0), body));
  const reverse = fix(run(objects, d => (d.kind === 'airship-engine' ? -ENGINE_REVERSE * ENGINE_THRUST : 0), body));
  const build = zero();
  for (const e of blocks) add(build, blockCost(e.kind));
  for (const d of objects) add(build, objectCost(d.kind));
  const checks: Check[] = [
    { ok: bases.length > 0, text: 'Есть потолок-основа' },
    { ok: blocks.length <= MAX_BLOCKS, text: `Блоков ${blocks.length} из ${MAX_BLOCKS}` },
    { ok: objects.length <= MAX_DEPLOYABLES, text: `Объектов ${objects.length} из ${MAX_DEPLOYABLES}` },
    { ok: connected(blocks), text: 'Все блоки соединены в одно целое' },
    { ok: balloons > 0, text: balloons ? `Шаров ${balloons}` : 'Нет ни одного шара: ставь на верхний потолок' },
    { ok: lift >= weight, text: lift >= weight ? `Подъёмная сила ${lift} кг держит вес ${weight} кг` : `Не взлетит: вес ${weight} кг больше подъёмной силы ${lift} кг, нужно ещё шаров: ${Math.ceil((weight - lift) / BALLOON_LIFT)}` },
    { ok: clashes.size === 0, text: clashes.size ? `Шаров с помехой: ${clashes.size}` : 'Шары не задевают друг друга и блоки' },
    { ok: wheels === 1, text: wheels > 1 ? `Штурвалов ${wheels}, нужен ровно один` : wheels ? 'Штурвал стоит: он задаёт нос' : 'Нет штурвала: он задаёт нос' },
    { ok: engines > 0, text: engines ? `Двигателей ${engines} из ${OBJECT_LIMIT['airship-engine']}` : 'Нет двигателя с пропеллером' },
    { ok: engines <= OBJECT_LIMIT['airship-engine']!, text: `Двигателей не больше ${OBJECT_LIMIT['airship-engine']}` },
  ];
  if (ahead?.yaw && ahead.yaw.hold > 1) checks.push({ ok: false, text: `Штурвал не удержит прямой ход: нужно ${Math.round(ahead.yaw.hold * 100)}% поворота` });
  return {
    blocks: blocks.length, bases: bases.length, objects: objects.length, balloons, engines, weight, lift, spare: lift - weight, health, forward, width, drag,
    ahead, reverse, fuelPerMinute: engines * ENGINE_FUEL_PER_SEC * 60, build, checks, clashes,
  };
}

export function blocksBalloon(resolved: Resolved, el: ResolvedElement): string | null {
  for (const d of resolved.deployables) {
    if (d.kind !== 'airship-balloon') continue;
    const host = resolved.elements.find(e => e.id === d.parent);
    if (!host) continue;
    if (standsOn(el, host)) return d.id;
    const base = balloonBase(host);
    if (probePoints(el).some(p => insideEnvelope(base, p, 0.05))) return d.id;
  }
  return null;
}
