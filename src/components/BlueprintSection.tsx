import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Viewer3D from './Viewer3D';
import GradeDialog from './GradeDialog';
import type { CameraMode, EditorState, EditorTool, RadialItem } from './Viewer3D';
import { ApiError, createScheme, emptyScheme, getScheme, listSchemes, saveScheme } from '../blueprint/schemesApi.ts';
import type { SceneKind, SchemeSummary } from '../blueprint/schemesApi.ts';
import { BOAT_BLOCKS, BOAT_DEPLOY_PLAN, BOAT_PLAN, BOAT_RES_KEYS, DECAY_HOURS, DECAY_START_HOURS, DECK, DECK_GROUPS, DRAG_MAX, DRAG_MAX_WIDTH, DRAG_MIN, DRAG_MIN_WIDTH, HOUSE_DEPLOY_GROUPS, objectCost, ENGINE_FUEL_PER_SEC, ENGINE_LEVER, ENGINE_THRUST, MAX_BLOCKS, MIN_MASS, SAIL_LEVER, SAIL_THRUST, SHALLOW_FACTOR, STATION_COST, VELOCITY_MAX, boatStats, describeBlock, isBoatScheme } from '../blueprint/boat.ts';
import type { BoatResKey, Run, Yaw } from '../blueprint/boat.ts';
import { AIRSHIP_DEPLOY_GROUPS, AIRSHIP_DEPLOY_PLAN, AIRSHIP_PLAN, AIR_MAX_ACCEL, AIR_VELOCITY_MAX, BALLOON_LIFT, airshipStats, describeBalloonClash, isAirshipScheme } from '../blueprint/airship.ts';
import { record, redo, startHistory, undo } from '../blueprint/history.ts';
import type { History } from '../blueprint/history.ts';
import { loadBlueprint } from '../blueprint/validate.ts';
import type { LoadResult } from '../blueprint/validate.ts';
import { GROUND_Y, KINDS } from '../blueprint/catalog.ts';
import { TERRAIN } from '../blueprint/terrain.ts';
import { RESOURCE_KEYS, costOf } from '../blueprint/cost.ts';
import { IO } from '../blueprint/io.ts';
import { SPRINKLER_RADIUS, simulate } from '../blueprint/iosim.ts';
import IOPanel from './IOPanel';
import ViewSettings from './ViewSettings';
import type { ResourceKey } from '../blueprint/cost.ts';
import { BUILD_PLAN, DEPLOY_PLAN, addDeployable, addElement, addElementAt, addWire, removeWire, regradeElements, regradeTargets, removeDeployable, removeElement, rotateElement, settle, upgradeElement } from '../blueprint/editor.ts';
import type { Regrade } from '../blueprint/editor.ts';
import type { Attach, Blueprint, Deployable, DeployableKind, ElementKind, Grade, Transform, Wire } from '../blueprint/types.ts';

import type { RaidView } from '../blueprint/raidOverlay.ts';
import type { RaidSimulation } from '../blueprint/splash.ts';
import type { RaidRequest, RaidResponse } from '../blueprint/raidWorker.ts';
import { EXPLOSIVE_SHORT_LABELS } from '../data/raidData.ts';
import type { RaidMethod } from '../types';
import { formatNum } from './ResourceRow';
import { isEn, plural, t } from '../i18n/index.ts';

const RAID_METHODS: { id: RaidMethod; label: string }[] = [
  { id: 'optimal', label: t('Оптимально') },
  { id: 'c4', label: 'C4' },
  { id: 'rocket', label: t('Ракеты') },
  { id: 'satchel', label: t('Сачели') },
  { id: 'explosiveAmmo', label: 'Ammo' },
];


const KIND_LABELS: Record<string, string> = {
  'square-foundation': t('Фундамент'),
  'triangle-foundation': t('Треугольный фундамент'),
  'wall': t('Стена'),
  'half-wall': t('Половинная стена'),
  'low-wall': t('Низкая стена'),
  'doorway': t('Дверной проём'),
  'window-frame': t('Оконный проём'),
  'wall-frame': t('Рама стены'),
  'square-floor': t('Пол'),
  'triangle-floor': t('Треугольный пол'),
  'floor-frame': t('Рама пола'),
  'triangle-floor-frame': t('Треугольная рама пола'),
  'stairs-l-shape': t('Лестница L'),
  'u-shaped-stairs': t('Лестница U'),
  'spiral-stairs': t('Винтовая лестница'),
  'spiral-stairs-triangle': t('Треугольная винтовая лестница'),
  'roof': t('Крыша'),
  'roof-triangle': t('Треугольная крыша'),
  'ramp': t('Съезд'),
  'foundation-steps': t('Ступени фундамента'),
  'tool-cupboard': t('Шкаф'),
  'wooden-door': t('Деревянная дверь'),
  'sheet-metal-door': t('Металлическая дверь'),
  'armored-door': t('Бронированная дверь'),
  'garage-door': t('Гаражная дверь'),
  'wooden-double-door': t('Двойная деревянная дверь'),
  'sheet-metal-double-door': t('Двойная металлическая дверь'),
  'armored-double-door': t('Двойная бронированная дверь'),
  'strengthened-glass-window': t('Укреплённое стекло'),
  'reinforced-glass-window': t('Усиленное стекло'),
  'metal-window-bars': t('Металлическая решётка'),
  'metal-embrasure': t('Металлическая амбразура'),
  'drop-box': t('Дроп-бокс'),
  'ladder-hatch': t('Люк с лестницей'),
  'triangle-ladder-hatch': t('Треугольный люк с лестницей'),
  'armored-ladder-hatch': t('Бронированный люк'),
  'armored-triangle-ladder-hatch': t('Треугольный бронированный люк'),
  'boat-hull': t('Корпус'),
  'boat-hull-triangle': t('Треугольный корпус'),
  'boat-floor': t('Пол'),
  'boat-floor-triangle': t('Треугольный пол'),
  'boat-floor-frame': t('Рама пола'),
  'boat-floor-frame-triangle': t('Треугольная рама пола'),
  'boat-wall': t('Стена'),
  'boat-doorway': t('Дверной проём'),
  'boat-window': t('Оконный проём'),
  'boat-low-wall': t('Низкая стена'),
  'boat-low-wall-barrier': t('Низкая стена с ограждением'),
  'boat-low-wall-cannon': t('Низкая стена с портом для пушки'),
  'boat-stairs': t('Лестница'),
  'airship-floor': t('Потолок-основа'),
  'airship-floor-triangle': t('Треугольный потолок-основа'),
  'sail': t('Парус'),
  'small-engine': t('Лодочный мотор'),
  'steering-wheel': t('Штурвал'),
  'cannon': t('Пушка'),
  'anchor': t('Якорь'),
  'plank': t('Доска'),
  'small-ramp': t('Трап'),
};

const GRADE_TITLES: Record<Grade, string> = {
  twig: t('Солома'), wood: t('Дерево'), stone: t('Камень'), metal: t('Металл'), armored: t('МВК'),
};

const GRADE_LABELS: Record<string, string> = {
  twig: t('солома'), wood: t('дерево'), stone: t('камень'), metal: t('металл'), armored: t('броня'),
};

/** Короткие подписи для кольца радиального меню. */
const SHORT_LABELS: Record<string, string> = {
  'square-foundation': t('Фундамент'), 'triangle-foundation': t('Тр. фунд.'), 'foundation-steps': t('Ступени'), 'ramp': t('Съезд'),
  'wall': t('Стена'), 'half-wall': t('Полустена'), 'low-wall': t('Низкая'), 'doorway': t('Проём'), 'window-frame': t('Окно'), 'wall-frame': t('Рама'),
  'square-floor': t('Пол'), 'triangle-floor': t('Тр. пол'), 'floor-frame': t('Рама пола'), 'triangle-floor-frame': t('Тр. рама'),
  'stairs-l-shape': t('Лестн. L'), 'u-shaped-stairs': t('Лестн. U'), 'spiral-stairs': t('Винтовая'), 'spiral-stairs-triangle': t('Тр. винтовая'), 'roof': t('Крыша'), 'roof-triangle': t('Тр. крыша'),
  'wooden-door': t('Дер. дверь'), 'sheet-metal-door': t('Мет. дверь'), 'armored-door': t('МВК дверь'),
  'wooden-double-door': t('Дер. двойная'), 'sheet-metal-double-door': t('Мет. двойная'), 'armored-double-door': t('МВК двойная'), 'garage-door': t('Гаражная'),
  'strengthened-glass-window': t('Стекло'), 'reinforced-glass-window': t('Ус. стекло'), 'metal-window-bars': t('Решётка'), 'metal-embrasure': t('Амбразура'),
  'tool-cupboard': t('Шкаф'), 'drop-box': t('Дроп-бокс'),
  'ladder-hatch': t('Люк'), 'triangle-ladder-hatch': t('Тр. люк'), 'armored-ladder-hatch': t('МВК люк'), 'armored-triangle-ladder-hatch': t('Тр. МВК люк'),
  'boat-hull': t('Корпус'), 'boat-hull-triangle': t('Тр. корпус'), 'boat-floor': t('Пол'), 'boat-floor-triangle': t('Тр. пол'), 'boat-floor-frame': t('Рама пола'), 'boat-floor-frame-triangle': t('Тр. рама'),
  'boat-wall': t('Стена'), 'boat-doorway': t('Проём'), 'boat-window': t('Окно'), 'boat-low-wall': t('Низкая'), 'boat-low-wall-barrier': t('Ограждение'), 'boat-low-wall-cannon': t('Порт'), 'boat-stairs': t('Лестница'),
  'airship-floor': t('Основа'), 'airship-floor-triangle': t('Тр. основа'),
  'sail': t('Парус'), 'small-engine': t('Мотор'), 'steering-wheel': t('Штурвал'), 'cannon': t('Пушка'), 'anchor': t('Якорь'), 'plank': t('Доска'), 'small-ramp': t('Трап'),
};

const BUILD_ICONS: Record<ElementKind, string> = {
  'square-foundation': 'foundation', 'triangle-foundation': 'foundation.triangle', 'foundation-steps': 'foundation.steps', 'ramp': 'ramp',
  'square-floor': 'floor', 'triangle-floor': 'floor.triangle', 'floor-frame': 'floor.frame', 'triangle-floor-frame': 'floor.triangle.frame',
  'wall': 'wall', 'doorway': 'wall.doorway', 'window-frame': 'wall.window', 'wall-frame': 'wall.frame', 'half-wall': 'wall.half', 'low-wall': 'wall.low',
  'stairs-l-shape': 'stairs_l', 'u-shaped-stairs': 'stairs_u', 'spiral-stairs': 'stairs_spiral', 'spiral-stairs-triangle': 'stairs.triangle.spiral', 'roof': 'roof', 'roof-triangle': 'roof.triangle',
  'boat-hull': 'hull_square', 'boat-hull-triangle': 'hull.triangle', 'boat-floor': 'floor', 'boat-floor-triangle': 'floor.triangle', 'boat-floor-frame': 'floor.frame', 'boat-floor-frame-triangle': 'floor.triangle.frame',
  'boat-wall': 'wall', 'boat-doorway': 'wall.doorway', 'boat-window': 'wall.window', 'boat-low-wall': 'wall.low', 'boat-low-wall-barrier': 'wall.low.barrier', 'boat-low-wall-cannon': 'wall.low.cannon',
  'boat-stairs': 'foundation.steps',
  'airship-floor': 'floor', 'airship-floor-triangle': 'floor.triangle',
};

const BUILD_DESCRIPTIONS: Record<ElementKind, string> = {
  'square-foundation': t('Каждому дому нужен фундамент'), 'triangle-foundation': t('Каждому дому нужен фундамент'),
  'foundation-steps': t('Пристраиваются к фундаменту или ставятся на пол: подъём на уровень выше'), 'ramp': t('Пандус для техники'),
  'square-floor': t('Пол или потолок — смотря где стоишь'), 'triangle-floor': t('Пол или потолок — смотря где стоишь'),
  'floor-frame': t('Рама, в которую ставятся люки и решётки'), 'triangle-floor-frame': t('Треугольная рама для люков и решёток'),
  'wall': t('Защити базу, обнеся её стенами'), 'doorway': t('Проход в комнату через дверь'),
  'window-frame': t('Проём в стене для оконных решёток и стекла'), 'wall-frame': t('Рама для гаражной и двойных дверей'),
  'half-wall': t('Половина высоты обычной стены'), 'low-wall': t('Треть высоты обычной стены'),
  'stairs-l-shape': t('Лестница буквой Г'), 'u-shaped-stairs': t('Лестница буквой П'),
  'spiral-stairs': t('Винтовая лестница на половину высоты блока'),
  'spiral-stairs-triangle': t('Винтовая лестница в треугольнике, на половину высоты блока'), 'roof': t('Шапка для твоего дома'), 'roof-triangle': t('Шапка для твоего дома'),
  'boat-hull': t('Основа корабля, ставится на воду'), 'boat-hull-triangle': t('Основа корабля, клином к носу снижает сопротивление'),
  'boat-floor': t('Палуба на верху стен'), 'boat-floor-triangle': t('Палуба на верху стен'),
  'boat-floor-frame': t('Рама палубы для люков'), 'boat-floor-frame-triangle': t('Треугольная рама палубы'),
  'boat-wall': t('Борт или переборка'), 'boat-doorway': t('Проход в рубку'), 'boat-window': t('Стена с окном'),
  'boat-low-wall': t('Фальшборт в треть высоты'), 'boat-low-wall-barrier': t('Фальшборт с ограждением'), 'boat-low-wall-cannon': t('Фальшборт с портом для пушки'),
  'boat-stairs': t('Прямая лестница на палубу выше'),
  'airship-floor': t('Основа дирижабля вместо фундамента: потолок, к нему крепятся стены'), 'airship-floor-triangle': t('Основа дирижабля вместо фундамента, клином к носу'),
};

const DEPLOY_ICONS: Partial<Record<DeployableKind, string>> = {
  'wooden-door': 'door.hinged.wood', 'sheet-metal-door': 'door.hinged.metal', 'armored-door': 'door.hinged.toptier',
  'wooden-double-door': 'door.double.hinged.wood', 'sheet-metal-double-door': 'door.double.hinged.metal', 'armored-double-door': 'door.double.hinged.toptier',
  'garage-door': 'wall.frame.garagedoor', 'strengthened-glass-window': 'wall.window.glass.reinforced', 'reinforced-glass-window': 'wall.window.bars.toptier',
  'metal-window-bars': 'wall.window.bars.metal', 'metal-embrasure': 'shutter.metal.embrasure.a', 'tool-cupboard': 'cupboard.tool', 'drop-box': 'dropbox',
  'ladder-hatch': 'floor.ladder.hatch', 'triangle-ladder-hatch': 'floor.triangle.ladder.hatch', 'armored-ladder-hatch': 'floor.ladder.hatch.toptier', 'armored-triangle-ladder-hatch': 'floor.triangle.ladder.hatch.toptier',
  ...Object.fromEntries(Object.entries(DECK).map(([k, v]) => [k, v.icon])),
};

for (const [k, v] of Object.entries(DECK)) {
  KIND_LABELS[k] = v.label;
  SHORT_LABELS[k] = v.short;
}

const DEPLOY_DESCRIPTIONS: Partial<Record<DeployableKind, string>> = {
  'sail': t('Тяга {n} Н по направлению паруса · на корпус или пол · R — повернуть на 45°', { n: SAIL_THRUST }),
  'small-engine': t('Тяга {n} Н, назад вдвое меньше · только на корпус · {fuel} топлива в секунду', { n: ENGINE_THRUST, fuel: ENGINE_FUEL_PER_SEC }),
  'steering-wheel': t('Нужен ровно один: задаёт нос корабля · R — повернуть на 45°'),
  'cannon': t('На корпус или пол · R — повернуть на 45°'),
  'anchor': t('На внешнее ребро палубы, висит за бортом'),
  'plank': t('Сходни на внешнем ребре палубы'),
  'small-ramp': t('Трап на внешнем ребре палубы'),
  'airship-balloon': t('Подъёмная сила {n} кг · на верхний потолок, купол 14.4 м не задевает блоки и другие шары', { n: BALLOON_LIFT }),
  'airship-engine': t('Корабельный мотор с пропеллером: тяга {n} Н вперёд, назад вдвое меньше · {fuel} топлива в секунду · R — повернуть на 45°', { n: ENGINE_THRUST, fuel: ENGINE_FUEL_PER_SEC }),
};

const blockDesc = (k: ElementKind) => {
  const b = BOAT_BLOCKS[k];
  return b ? t('{desc} · {mass} кг · {hp} HP', { desc: BUILD_DESCRIPTIONS[k], mass: b.mass, hp: b.health }) : BUILD_DESCRIPTIONS[k];
};

/** Радиальные меню: блоки строительного плана, объекты, апгрейд и снос киянкой. */
const RADIAL: Record<EditorTool, RadialItem[]> = {
  build: BUILD_PLAN.flatMap(g => g.kinds).map(k => ({ id: k, label: KIND_LABELS[k], short: SHORT_LABELS[k], img: `/icons/build/${BUILD_ICONS[k]}.webp`, desc: BUILD_DESCRIPTIONS[k], mono: true })),
  deploy: DEPLOY_PLAN.flatMap(g => g.kinds).map(k => ({ id: k, label: KIND_LABELS[k], short: SHORT_LABELS[k], img: `/icons/items/${DEPLOY_ICONS[k]}.webp` })),
  hammer: [
    { id: 'twig', label: t('Солома'), img: '/icons/grade/straw.webp' }, { id: 'wood', label: t('Дерево') }, { id: 'stone', label: t('Камень') },
    { id: 'metal', label: t('Металл') }, { id: 'armored', label: t('МВК') }, { id: 'rotate', label: t('Повернуть'), img: '/icons/grade/rotate.webp', mono: true }, { id: 'remove', label: t('Снести') },
  ],  view: [],
  wire: [],
};

const RADIAL_BOAT: Record<EditorTool, RadialItem[]> = {
  build: BOAT_PLAN.flatMap(g => g.kinds).map(k => ({ id: k, label: KIND_LABELS[k], short: SHORT_LABELS[k], img: `/icons/build/${BUILD_ICONS[k]}.webp`, desc: blockDesc(k), mono: true })),
  deploy: BOAT_DEPLOY_PLAN.flatMap(g => g.kinds).map(k => ({ id: k, label: KIND_LABELS[k], short: SHORT_LABELS[k], img: `/icons/items/${DEPLOY_ICONS[k]}.webp`, desc: DEPLOY_DESCRIPTIONS[k] })),
  hammer: [{ id: 'rotate', label: t('Повернуть'), img: '/icons/grade/rotate.webp', mono: true }, { id: 'remove', label: t('Снести') }],
  view: [],
  wire: [],
};

const RADIAL_AIRSHIP: Record<EditorTool, RadialItem[]> = {
  build: AIRSHIP_PLAN.flatMap(g => g.kinds).map(k => ({ id: k, label: KIND_LABELS[k], short: SHORT_LABELS[k], img: `/icons/build/${BUILD_ICONS[k]}.webp`, desc: blockDesc(k), mono: true })),
  deploy: AIRSHIP_DEPLOY_PLAN.flatMap(g => g.kinds).map(k => ({ id: k, label: KIND_LABELS[k], short: SHORT_LABELS[k], img: `/icons/items/${DEPLOY_ICONS[k]}.webp`, desc: DEPLOY_DESCRIPTIONS[k] })),
  hammer: RADIAL_BOAT.hammer,
  view: [],
  wire: [],
};

const BOAT_RES_ITEMS: Record<BoatResKey, [string, string]> = {
  wood: ['wood', t('Дерево')], stone: ['stones', t('Камень')], lgf: ['lowgradefuel', t('Низкосортное топливо')], metal: ['metal.fragments', t('Металлические фрагменты')],
  hqm: ['metal.refined', isEn ? 'HQM' : 'МВК'], scrap: ['scrap', t('Металлолом')], cloth: ['cloth', t('Ткань')], tarp: ['tarp', t('Брезент')], gears: ['gears', t('Шестерёнки')],
  rope: ['rope', t('Верёвка')], techparts: ['techparts', t('Микросхемы')], sewingkit: ['sewingkit', t('Швейный набор')],
  bpbasic: ['basicblueprintfragment', t('Фрагменты чертежей')], bpadvanced: ['advancedblueprintfragment', t('Продвинутые фрагменты чертежей')],
  propane: ['propanetank', t('Пустой баллон пропана')], sheetmetal: ['sheetmetal', t('Листовой металл')], spring: ['metalspring', t('Металлическая пружина')],
  computer: ['targeting.computer', t('Компьютер наведения')], camera: ['cctv.camera', t('Камера видеонаблюдения')],
};
const BOAT_RES_ICONS = Object.fromEntries(Object.entries(BOAT_RES_ITEMS).map(([k, [icon]]) => [k, `/icons/items/${icon}.webp`])) as Record<BoatResKey, string>;
const BOAT_RES_LABELS = Object.fromEntries(Object.entries(BOAT_RES_ITEMS).map(([k, [, label]]) => [k, label])) as Record<BoatResKey, string>;

const speedText = (v: number) => t('{ms} м/с · {kmh} км/ч', { ms: v.toFixed(1), kmh: Math.round(v * 3.6) });

const yawText = (yaw: Yaw) => t(yaw.left ? 'влево · штурвал {p}%' : 'вправо · штурвал {p}%', { p: Math.round(yaw.hold * 100) });

const RunRow: React.FC<{ title: string; run: Run | null; mass: number }> = ({ title, run, mass }) => (
  <tr>
    <td className="bp__counts-label">{title}</td>
    <td className="bp__counts-n" data-tip={run ? [
      t('Тяга {f} Н / {m} кг = {a} м/с² · сопротивление {d} (лобовая ширина {w} м)', { f: formatNum(Math.round(run.force)), m: formatNum(mass), a: run.accel.toFixed(2), d: run.drag.toFixed(2), w: run.width.toFixed(1) }),
      ...(run.offBow > 1 ? [t('ход под {deg}° к носу', { deg: Math.round(run.offBow) })] : []),
      run.yaw ? t('уводит {yaw}', { yaw: yawText(run.yaw) }) : t('идёт прямо'),
    ].join(' · ') : undefined} data-tip-pos="left">
      {run ? speedText(run.speed) : '—'}
    </td>
  </tr>
);


const FOV = { min: 70, max: 90, default: 75, key: 'bp.fov' };

function usePref<T>(key: string, initial: T, valid: (v: unknown) => boolean): [T, (v: T | ((cur: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return initial;
      const v = JSON.parse(raw);
      return valid(v) ? v as T : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback((v: T | ((cur: T) => T)) => setValue(cur => {
    const next = typeof v === 'function' ? (v as (c: T) => T)(cur) : v;
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { return next; }
    return next;
  }), [key]);
  return [value, set];
}

function savedFov(): number {
  try {
    const v = Number(localStorage.getItem(FOV.key));
    return v >= FOV.min && v <= FOV.max ? v : FOV.default;
  } catch {
    return FOV.default;
  }
}

/** Содержание по дням и иконки ресурсов. */
const UPKEEP_DAYS = [1, 2, 3, 5, 10, 15, 20, 25, 30];
const RES_ICONS: Record<ResourceKey, string> = { wood: '/icons/items/wood.webp', stone: '/icons/items/stones.webp', metal: '/icons/items/metal.fragments.webp', hqm: '/icons/items/metal.refined.webp' };
const RES_LABELS: Record<ResourceKey, string> = { wood: t('Дерево'), stone: t('Камень'), metal: t('Металлические фрагменты'), hqm: isEn ? 'HQM' : 'МВК' };

/** Иконки нижней панели: строительный план, киянка, объект. */
const ToolIcon: React.FC<{ tool: EditorTool }> = ({ tool }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {tool === 'build' && <><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" /><path d="M3.5 9.5h17M9.5 9.5v11M14 14h4M14 17h4" /></>}
    {tool === 'hammer' && <><path d="M14.5 3.5l6 6-2.5 2.5-6-6z" /><path d="M13 8L4 17l3 3 9-9" /></>}
    {tool === 'deploy' && <><path d="M6 21V3h12v18" /><path d="M4 21h16" /><circle cx="14.5" cy="12" r="0.9" fill="currentColor" /></>}
    {tool === 'wire' && <><circle cx="5" cy="18" r="2" /><circle cx="19" cy="6" r="2" /><path d="M6.5 16.5C9 12 8 9 12 9s5-1 5.5-1.5" /></>}
  </svg>
);

interface Current {
  id: string | null;
  version: number;
  saved: string;
}

function urlScheme(): string | null {
  return new URLSearchParams(window.location.search).get('bp');
}

function setUrlScheme(id: string | null): void {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('bp', id); else url.searchParams.delete('bp');
  window.history.replaceState(null, '', url);
}

const NO_RESULT: LoadResult = { blueprint: null, resolved: null, issues: [] };

const UpkeepDays: React.FC<{ upkeep: Record<ResourceKey, number> }> = ({ upkeep }) => {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const keys = RESOURCE_KEYS.filter(k => upkeep[k] > 0);
  return (
    <span
      className="upkeep__trigger"
      onMouseEnter={e => { const r = e.currentTarget.getBoundingClientRect(); setPos({ left: r.left, top: Math.max(8, Math.min(r.bottom + 6, window.innerHeight - 360)) }); }}
      onMouseLeave={() => setPos(null)}
    >
      {t('в сутки')}
      {pos && (
        <div className="upkeep__popup" style={{ left: pos.left, top: pos.top }}>
          <table className="cost__days">
            <thead>
              <tr>
                <th>{t('Дней')}</th>
                {keys.map(k => <th key={k}><img src={RES_ICONS[k]} alt={RES_LABELS[k]} title={RES_LABELS[k]} /></th>)}
              </tr>
            </thead>
            <tbody>
              {UPKEEP_DAYS.map(d => (
                <tr key={d}>
                  <td>{d}</td>
                  {keys.map(k => <td key={k}>{formatNum(Math.ceil(upkeep[k] * d))}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </span>
  );
};

const BlueprintSection: React.FC = () => {
  const [schemes, setSchemes] = useState<SchemeSummary[] | null>(null);
  const [current, setCurrent] = useState<Current | null>(null);
  const [hist, setHist] = useState<History<Blueprint> | null>(null);
  const [status, setStatus] = useState<{ text: string; bad?: boolean; reload?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState<{ name: string; scene: SceneKind } | null>(null);
  const [collapsedNote, setCollapsedNote] = useState('');
  const [gradeOpen, setGradeOpen] = useState(false);
  const [cameraMode, setCameraMode] = usePref<CameraMode>('bp.camera', 'fly', v => v === 'fly' || v === 'orbit');
  const [showSockets, setShowSockets] = usePref('bp.sockets', false, v => typeof v === 'boolean');
  const [showPrivilege, setShowPrivilege] = usePref('bp.zones', true, v => typeof v === 'boolean');
  const [showSprinklers, setShowSprinklers] = usePref('bp.sprinklerZones', true, v => typeof v === 'boolean');
  const [showCupboard, setShowCupboard] = usePref('bp.cupboardGlow', true, v => typeof v === 'boolean');
  const [deckGroup, setDeckGroup] = usePref('bp.deckGroup', DECK_GROUPS[0].group, v => DECK_GROUPS.some(g => g.group === v));
  const [airGroup, setAirGroup] = usePref('bp.airGroup', AIRSHIP_DEPLOY_GROUPS[0].group, v => AIRSHIP_DEPLOY_GROUPS.some(g => g.group === v));
  const [houseGroup, setHouseGroup] = usePref('bp.houseGroup', HOUSE_DEPLOY_GROUPS[0].group, v => HOUSE_DEPLOY_GROUPS.some(g => g.group === v));
  const [fov, setFov] = useState(savedFov);
  const changeFov = (v: number) => {
    setFov(v);
    try { localStorage.setItem(FOV.key, String(v)); } catch { return; }
  };
  const [raidOn, setRaidOn] = useState(() => new URLSearchParams(window.location.search).get('raid') === '1');
  const [raidMethod, setRaidMethod] = useState<RaidMethod>('optimal');
  const [raidPlay, setRaidPlay] = useState(0);
  const [showImpacts, setShowImpacts] = useState(true);

  // Режим стройки включён всегда: документ правится напрямую
  const [tool, setTool] = useState<EditorTool>('view');
  const [buildKind, setBuildKind] = useState<ElementKind>('square-foundation');
  const [deployKind, setDeployKind] = useState<DeployableKind>('wooden-door');

  const doc = hist?.present ?? null;
  const result: LoadResult = useMemo(() => (doc ? loadBlueprint(doc) : NO_RESULT), [doc]);
  const docJson = useMemo(() => (doc ? JSON.stringify(doc) : ''), [doc]);
  const dirty = !!current && !!doc && docJson !== current.saved;

  const open = useCallback(async (id: string) => {
    setBusy(true);
    try {
      const sc = await getScheme(id);
      setCurrent({ id: sc.id, version: sc.version, saved: JSON.stringify(sc.doc) });
      setHist(startHistory(sc.doc));
      setUrlScheme(sc.id);
      setStatus(null);
      setRaidPlay(0);
      setCollapsedNote('');
    } catch (e) {
      setStatus({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    listSchemes().then(list => {
      setSchemes(list);
      const wanted = urlScheme();
      const id = list.find(x => x.id === wanted)?.id ?? list[0]?.id;
      if (id) open(id);
      else { setCurrent({ id: null, version: 0, saved: '' }); setHist(startHistory(emptyScheme(t('Новая постройка'), 'empty'))); }
    }).catch((e: Error) => {
      setSchemes([]);
      setStatus({ text: t('{err}: схемы не загрузить и не сохранить, можно только строить', { err: e.message }), bad: true });
      setCurrent(null);
      setHist(startHistory(emptyScheme(t('Новая постройка'), 'empty')));
    });
  }, [open]);

  const confirmLeave = () => !dirty || window.confirm(t('В схеме есть несохранённые изменения. Уйти без сохранения?'));
  const chooseScheme = (id: string) => {
    if (id === current?.id || !confirmLeave()) return;
    open(id);
  };

  const create = async () => {
    if (!creating) return;
    const name = creating.name.trim() || (creating.scene === 'boat' ? t('Новый корабль') : creating.scene === 'airship' ? t('Новый дирижабль') : t('Новая постройка'));
    setBusy(true);
    try {
      const sc = await createScheme(name, emptyScheme(name, creating.scene));
      setSchemes(list => [...(list ?? []), sc]);
      setCurrent({ id: sc.id, version: sc.version, saved: JSON.stringify(sc.doc) });
      setHist(startHistory(sc.doc));
      setUrlScheme(sc.id);
      setCreating(null);
      setStatus({ text: t('Схема создана') });
      setRaidPlay(0);
      setCollapsedNote('');
    } catch (e) {
      setStatus({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  const save = useCallback(async () => {
    if (!current?.id || !doc || busy) return;
    setBusy(true);
    try {
      const sc = await saveScheme(current.id, doc.meta.name, doc, current.version);
      setCurrent({ id: sc.id, version: sc.version, saved: JSON.stringify(sc.doc) });
      setHist(h => (h && JSON.stringify(h.present) === JSON.stringify(sc.doc) ? h : h && { ...h, present: sc.doc }));
      setSchemes(list => (list ?? []).map(x => (x.id === sc.id ? { ...sc } : x)));
      setStatus({ text: t('Сохранено') });
    } catch (e) {
      const conflict = e instanceof ApiError && e.status === 409;
      setStatus({ text: conflict ? t('Схему уже сохранили в другом окне. Загрузи сохранённую версию, твои правки при этом пропадут') : (e as Error).message, bad: true, reload: conflict });
    } finally {
      setBusy(false);
    }
  }, [current, doc, busy]);

  const doUndo = useCallback(() => setHist(h => (h ? undo(h) : h)), []);
  const doRedo = useCallback(() => setHist(h => (h ? redo(h) : h)), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!(e.metaKey || e.ctrlKey) || document.querySelector('dialog[open]')) return;
      if (e.code === 'KeyZ') { (e.shiftKey ? doRedo : doUndo)(); e.preventDefault(); }
      else if (e.code === 'KeyY') { doRedo(); e.preventDefault(); }
      else if (e.code === 'KeyS') { save(); e.preventDefault(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [doUndo, doRedo, save]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    if (!status || status.bad) return;
    const t = setTimeout(() => setStatus(null), 2500);
    return () => clearTimeout(t);
  }, [status]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.metaKey || e.ctrlKey || document.querySelector('dialog[open]')) return;
      const t = ({ Digit1: 'build', Digit2: 'hammer', Digit3: 'deploy', Digit4: 'wire' } as Record<string, EditorTool>)[e.code];
      if (t) { setTool(cur => (cur === t ? 'view' : t)); e.preventDefault(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const applyDoc = useCallback((next: Blueprint) => {
    const { blueprint: settled, collapsed } = settle(next);
    setCollapsedNote(collapsed.length ? t('Обрушилось без опоры: {n} ({ids})', { n: collapsed.length, ids: collapsed.join(', ') }) : '');
    setHist(h => (h ? record(h, settled) : h));
    setRaidPlay(0);
  }, []);
  const rename = (name: string) => setHist(h => (h ? record(h, { ...h.present, meta: { ...h.present.meta, name } }, 'name') : h));

  const { blueprint, resolved, issues } = result;
  const isBoat = isBoatScheme(blueprint ?? doc);
  const isAirship = isAirshipScheme(blueprint ?? doc);
  useEffect(() => {
    setBuildKind(isAirship ? 'airship-floor' : isBoat ? 'boat-hull' : 'square-foundation');
    setDeployKind(isAirship ? 'airship-balloon' : isBoat ? 'steering-wheel' : 'wooden-door');
  }, [isBoat, isAirship]);
  const rock = blueprint?.terrain?.[0];
  const rockInfo = rock ? TERRAIN[rock.kind] : null;
  const rockOffset = rock ? Math.round((rock.position[1] - GROUND_Y) * 100) / 100 : 0;
  const setRockOffset = (offset: number) => setHist(h => {
    const d = h?.present;
    if (!h || !d?.terrain?.length) return h;
    const y = Math.round((GROUND_Y + offset) * 1000) / 1000 + 0;
    return record(h, { ...d, terrain: d.terrain.map((t, i) => (i === 0 ? { ...t, position: [t.position[0], y, t.position[2]] as [number, number, number] } : t)) }, 'rock');
  });
  const hasCupboard = !!resolved?.deployables.some(d => d.kind === 'tool-cupboard');
  const hasSprinklers = !!resolved?.deployables.some(d => d.kind === 'sprinkler') || (tool === 'deploy' && deployKind === 'sprinkler');
  useEffect(() => {
    if (!hasSprinklers) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.code !== 'KeyE' || document.querySelector('dialog[open]')) return;
      setShowSprinklers(v => !v);
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [hasSprinklers, setShowSprinklers]);
  const raidActive = raidOn && hasCupboard;

  const editor = useMemo<EditorState | null>(() => {
    if (!blueprint) return null;
    return {
      tool, kind: buildKind, deployKind, blueprint, radial: isAirship ? RADIAL_AIRSHIP : isBoat ? RADIAL_BOAT : RADIAL,
      // новые блоки — из веток, как в игре; грейд меняется киянкой
      onPlace: (kind: ElementKind, attach: Attach) => applyDoc(addElement(blueprint, kind, attach, isBoat ? 'wood' : 'twig')),
      onPlaceFree: (kind: ElementKind, t: Transform) => applyDoc(addElementAt(blueprint, kind, t, isBoat ? 'wood' : 'twig')),
      onDeploy: (d: Omit<Deployable, 'id'>) => applyDoc(addDeployable(blueprint, d)),
      onRemove: (id: string, deployable: boolean) => applyDoc(deployable ? removeDeployable(blueprint, id) : removeElement(blueprint, id)),
      onWire: (w: Omit<Wire, 'id'>) => applyDoc(addWire(blueprint, w)),
      onUnwire: (id: string) => applyDoc(removeWire(blueprint, id)),
      onRadial: (t: EditorTool, itemId: string, targetId: string | null, targetDeployable: boolean) => {
        if (t === 'build') setBuildKind(itemId as ElementKind);
        else if (t === 'deploy') setDeployKind(itemId as DeployableKind);
        else if (targetId) {
          if (itemId === 'rotate') { if (!targetDeployable) applyDoc(rotateElement(blueprint, targetId)); }
          else if (itemId === 'remove') applyDoc(targetDeployable ? removeDeployable(blueprint, targetId) : removeElement(blueprint, targetId));
          else if (!targetDeployable) applyDoc(upgradeElement(blueprint, targetId, itemId as Grade));
        }
      },
    };
  }, [blueprint, tool, buildKind, deployKind, applyDoc, isBoat, isAirship]);

  // Рейд считается в веб-воркере и только когда включён показ: интерфейс не замирает
  const [raid, setRaid] = useState<{ sim: RaidSimulation; targetPos: [number, number, number]; value: number } | null>(null);
  const [raidBusy, setRaidBusy] = useState(false);
  const workerRef = useRef<Worker | null>(null);
  const requestId = useRef(0);
  useEffect(() => {
    const w = new Worker(new URL('../blueprint/raidWorker.ts', import.meta.url), { type: 'module' });
    workerRef.current = w;
    w.onmessage = (e: MessageEvent<RaidResponse>) => {
      if (e.data.id !== requestId.current) return;
      setRaidBusy(false);
      setRaid(e.data.sim && e.data.targetPos ? { sim: e.data.sim, targetPos: e.data.targetPos, value: e.data.value } : null);
    };
    return () => { w.terminate(); workerRef.current = null; };
  }, []);
  useEffect(() => {
    if (!raidActive || !blueprint || !resolved || !workerRef.current) { setRaid(null); return; }
    const id = ++requestId.current;
    setRaidBusy(true);
    const req: RaidRequest = { id, blueprint, method: raidMethod };
    workerRef.current.postMessage(req);
  }, [raidActive, blueprint, resolved, raidMethod]);

  const sim = raid?.sim ?? null;

  const raidView = useMemo<RaidView | null>(() => {
    if (!raidActive || !raid || !sim) return null;
    const line: [number, number, number][] = [
      ...sim.stages.map(st => st.shot.point),
      [raid.targetPos[0], raid.targetPos[1] + 0.8, raid.targetPos[2]],
    ];
    const view: RaidView = { ids: sim.broken, line, stages: sim.stages.map(st => ({ ids: st.broken })) };
    if (!showImpacts) return view;
    return { ...view, impacts: sim.stages.map(st => ({ point: st.shot.point, count: st.shot.count })) };
  }, [raidActive, raid, sim, showImpacts]);

  const describeUnits = (units: Partial<Record<string, number>>) =>
    Object.entries(units).filter(([, n]) => (n ?? 0) > 0)
      .map(([ex, n]) => `${EXPLOSIVE_SHORT_LABELS[ex as keyof typeof EXPLOSIVE_SHORT_LABELS] ?? ex} ×${n}`).join(' + ');

  const toggleRaid = (on: boolean) => { setRaidOn(on); setRaidPlay(0); };
  const errors = issues.filter(i => i.level === 'error');
  const warnings = issues.filter(i => i.level === 'warning');

  const cost = useMemo(() => (!isBoat && resolved && resolved.elements.length > 0 ? costOf(resolved) : null), [resolved, isBoat]);
  const ioSim = useMemo(() => (resolved && resolved.deployables.some(d => IO[d.kind] || d.kind.endsWith('planter')) ? simulate(resolved) : null), [resolved]);
  const objectsCost = useMemo(() => {
    if (isBoat || !resolved) return null;
    const sum: Partial<Record<BoatResKey, number>> = {};
    for (const d of resolved.deployables) {
      if (!(d.kind in DECK)) continue;
      for (const [k, v] of Object.entries(objectCost(d.kind)) as [BoatResKey, number][]) sum[k] = (sum[k] ?? 0) + v;
    }
    return Object.keys(sum).length ? sum : null;
  }, [resolved, isBoat]);
  const boat = useMemo(() => (isBoat && !isAirship && resolved ? boatStats(resolved) : null), [resolved, isBoat, isAirship]);
  const air = useMemo(() => (isAirship && resolved ? airshipStats(resolved) : null), [resolved, isAirship]);

  const counts = useMemo(() => {
    if (!resolved) return [];
    const map = new Map<string, number>();
    for (const e of resolved.elements) map.set(`${e.kind}|${e.grade}`, (map.get(`${e.kind}|${e.grade}`) ?? 0) + 1);
    for (const d of resolved.deployables) map.set(`${d.kind}|`, (map.get(`${d.kind}|`) ?? 0) + 1);
    return [...map.entries()].map(([key, n]) => {
      const [kind, grade] = key.split('|');
      const isElement = kind in KINDS;
      return { key, label: KIND_LABELS[kind] ?? kind, grade: isElement && !KINDS[kind as ElementKind].boat ? GRADE_LABELS[grade] ?? grade : '', n };
    });
  }, [resolved]);

  return (
    <section className="bp">
      <div className="bp__layout">
        <div className="bp__left">
          <div className="bp__preset">
            <span className="bp__side-title">{t('Схема')}</span>
            <div className="bp__scheme-row">
              <select className="bp__preset-select" value={current?.id ?? ''} onChange={e => chooseScheme(e.target.value)} disabled={!schemes?.length || busy} aria-label={t('Схема')}>
                {!current?.id && <option value="">{schemes ? t('Без схемы') : t('Загрузка…')}</option>}
                {(schemes ?? []).map(x => <option key={x.id} value={x.id}>{t(x.name)}</option>)}
              </select>
              <button type="button" className="bp__icon-btn" onClick={() => setCreating(c => (c ? null : { name: t('Новая постройка'), scene: 'empty' }))} disabled={busy || schemes === null} aria-expanded={!!creating} aria-label={t('Новая схема')} data-tip={t('Новая схема')} data-tip-pos="left">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              </button>
            </div>
            {creating && (
              <form className="bp__new" onSubmit={e => { e.preventDefault(); if (confirmLeave()) create(); }}>
                <input className="bp__name" value={creating.name} onChange={e => setCreating({ ...creating, name: e.target.value })} maxLength={120} autoFocus aria-label={t('Название новой схемы')} />
                <div className="bp__new-kind" role="radiogroup" aria-label={t('Сцена')}>
                  {([['empty', t('Пустое пространство'), t('Новая постройка')], ['rock', t('Скала God Rock'), t('Новая постройка')], ['boat', t('Корабль на воде'), t('Новый корабль')], ['airship', t('Дирижабль в небе'), t('Новый дирижабль')]] as [SceneKind, string, string][]).map(([id, label, def]) => (
                    <label key={id}>
                      <input type="radio" checked={creating.scene === id} onChange={() => setCreating(c => c && { scene: id, name: c.name === t('Новая постройка') || c.name === t('Новый корабль') || c.name === t('Новый дирижабль') ? def : c.name })} /> {label}
                    </label>
                  ))}
                </div>
                <div className="bp__range-actions">
                  <button type="submit" className="bp__upload-btn" disabled={busy}>{t('Создать')}</button>
                  <button type="button" className="raid-tier__btn" onClick={() => setCreating(null)}>{t('Отмена')}</button>
                </div>
              </form>
            )}
          </div>
          <aside className="bp__panel">
            {doc ? (
              <input className="bp__panel-title bp__title-input" value={t(doc.meta.name)} onChange={e => rename(e.target.value)} maxLength={120} aria-label={t('Название схемы')} />
            ) : (
              <div className="bp__panel-title">{t('Загрузка…')}</div>
            )}
            <div className="bp__toolbar" role="toolbar" aria-label={t('Правка')}>
              <button type="button" className="bp__icon-btn" onClick={doUndo} disabled={!hist?.past.length} aria-label={t('Отменить')} data-tip={t('Отменить (Cmd+Z)')}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
              </button>
              <button type="button" className="bp__icon-btn" onClick={doRedo} disabled={!hist?.future.length} aria-label={t('Вернуть')} data-tip={t('Вернуть (Shift+Cmd+Z)')}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg>
              </button>
              {!isBoat && <button type="button" className="raid-tier__btn" onClick={() => setGradeOpen(true)} disabled={!blueprint?.elements.length} data-tip={t('Сменить материал сразу у многих блоков')}>{t('Материал')}</button>}
              <button type="button" className="bp__upload-btn bp__save" onClick={save} disabled={!dirty || busy || !current?.id}>{busy ? t('Сохраняю…') : t('Сохранить')}</button>
              <span className={`bp__save-state${dirty ? ' bp__save-state--dirty' : ''}`}>{!current?.id ? t('без базы') : dirty ? t('есть изменения') : t('сохранено')}</span>
            </div>
            {status && (
              <p className={`bp__status${status.bad ? ' bp__status--bad' : ''}`}>
                {status.text}
                {status.reload && current?.id && <> <button type="button" className="raid-tier__btn raid-tier__btn--sm" onClick={() => open(current.id!)}>{t('Загрузить')}</button></>}
              </p>
            )}
            {blueprint?.meta.gameVersion && <div className="bp__meta">{t('Игра {v}', { v: blueprint.meta.gameVersion })}</div>}

            {rock && rockInfo && (
              <section className="bp__terrain">
                <div className="bp__section-title">{rockInfo.label}</div>
                <label className="bp__range">
                  <span>{t('Высота')}</span>
                  <input
                    type="range" min={rockInfo.offset.min} max={rockInfo.offset.max} step={rockInfo.offset.step} value={rockOffset}
                    onChange={e => setRockOffset(Number(e.target.value))} aria-label={t('{label}: высота над землёй', { label: rockInfo.label })}
                  />
                  <output>{rockOffset > 0 ? '+' : ''}{rockOffset.toFixed(2)} {t('м')}</output>
                </label>
                <div className="bp__range-actions">
                  <button type="button" className="raid-tier__btn raid-tier__btn--sm" onClick={() => setRockOffset(Math.max(rockInfo.offset.min, rockOffset - rockInfo.offset.nudge))}>−{rockInfo.offset.nudge} {t('м')}</button>
                  <button type="button" className="raid-tier__btn raid-tier__btn--sm" onClick={() => setRockOffset(Math.min(rockInfo.offset.max, rockOffset + rockInfo.offset.nudge))}>+{rockInfo.offset.nudge} {t('м')}</button>
                  <button type="button" className="raid-tier__btn raid-tier__btn--sm" onClick={() => setRockOffset(0)} disabled={rockOffset === 0}>{t('Сбросить')}</button>
                </div>
                <p className="bp__range-hint">{rockInfo.hint}</p>
              </section>
            )}

            {errors.length > 0 && (
              <div className="bp__issues bp__issues--error">
                <div className="bp__issues-title">{t('Ошибки ({n})', { n: errors.length })}</div>
                <ul>
                  {errors.map((i, idx) => (
                    <li key={idx}><code>{i.code}</code>{i.id ? <> «{i.id}»</> : null}: {i.message}</li>
                  ))}
                </ul>
              </div>
            )}
            {warnings.length > 0 && (
              <div className="bp__issues bp__issues--warning">
                <div className="bp__issues-title">{t('Предупреждения ({n})', { n: warnings.length })}</div>
                <ul>
                  {warnings.map((i, idx) => (
                    <li key={idx}><code>{i.code}</code>{i.id ? <> «{i.id}»</> : null}: {i.message}</li>
                  ))}
                </ul>
              </div>
            )}

            {collapsedNote && <p className="palette__note">{collapsedNote}</p>}


            {resolved && hasCupboard && raidBusy && (
              <section className="raid-panel">
                <label className="bp__toggle raid-panel__toggle">
                  <input type="checkbox" checked={raidOn} onChange={e => toggleRaid(e.target.checked)} />
                  {t('Показать рейд')}
                </label>
                <p className="raid-panel__hint">{t('Считаю рейд…')}</p>
              </section>
            )}
            {resolved && hasCupboard && !raidBusy && !raid && (
              <section className="raid-panel">
                <label className="bp__toggle raid-panel__toggle">
                  <input type="checkbox" checked={raidOn} onChange={e => toggleRaid(e.target.checked)} />
                  {t('Показать рейд')}
                </label>
              </section>
            )}
            {resolved && hasCupboard && !raidBusy && raid && sim && (
              <section className="raid-panel">
                <label className="bp__toggle raid-panel__toggle">
                  <input type="checkbox" checked={raidOn} onChange={e => toggleRaid(e.target.checked)} />
                  {t('Показать рейд')}
                </label>

                {raidOn && (
                  <>
                    <div className="bp__presets raid-panel__methods" role="group" aria-label={t('Чем рейдим')}>
                      {RAID_METHODS.map(m => (
                        <button
                          key={m.id}
                          type="button"
                          className={`raid-tier__btn raid-tier__btn--sm${m.id === raidMethod ? ' raid-tier__btn--active' : ''}`}
                          onClick={() => { setRaidMethod(m.id); setRaidPlay(0); }}
                          aria-pressed={m.id === raidMethod}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    <div className="raid-panel__best">
                      <div className="raid-panel__best-line">
                        <b>{formatNum(sim!.sulfur)}</b> {t('серы')} · {describeUnits(sim!.units)}
                      </div>
                      <div className="raid-panel__best-line">
                        {t('открывает {n} {cav} · ценность {v} · этапов {s}', { n: sim!.openedIds.length, cav: plural(sim!.openedIds.length, ['полость', 'полости', 'полостей'], ['cavity', 'cavities']), v: raid.value, s: sim!.stages.length })}
                      </div>
                    </div>

                    <label className="bp__toggle">
                      <input type="checkbox" checked={showImpacts} onChange={e => setShowImpacts(e.target.checked)} />
                      {t('Показать точки удара')}
                    </label>

                    {sim && sim.stages.length > 0 && (
                      <div className="raid-panel__actions">
                        <button type="button" className="bp__upload-btn" onClick={() => setRaidPlay(n => n + 1)}>{t('Воспроизвести')}</button>
                        <button type="button" className="raid-tier__btn" onClick={() => setRaidPlay(0)} disabled={raidPlay === 0}>{t('Сбросить')}</button>
                      </div>
                    )}
                    <p className="raid-panel__hint">{t('Урон по правилам и данным игры: защита грейда и дверей, падение урона до ближайшей точки коробки блока, видимость по двум лучам. C4 и сачель сажаются на блок, ракета и разрывные бьют по области. «Оптимально» смешивает ракеты, C4 и разрывные.')}</p>
                  </>
                )}
              </section>
            )}

            {resolved && counts.length > 0 && (
              <>
                <div className="bp__section-title">{t('Состав')}</div>
                <table className="bp__counts">
                  <tbody>
                    {counts.map(c => (
                      <tr key={c.key}>
                        <td className="bp__counts-label">{c.label}{c.grade ? <span className="bp__counts-grade"> · {c.grade}</span> : null}</td>
                        <td className="bp__counts-n">×{c.n}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {boat && (
              <section className="cost boat">
                <div className="bp__section-title">{t('Корабль')}</div>
                <table className="bp__counts">
                  <tbody>
                    <tr><td className="bp__counts-label">{t('Масса')}</td><td className="bp__counts-n" data-tip={t('Сумма масс блоков {m} кг, в физике не меньше {min} кг; объекты массу не добавляют', { m: formatNum(boat.massBlocks), min: formatNum(MIN_MASS) })} data-tip-pos="left">{formatNum(boat.mass)} {t('кг')}</td></tr>
                    <tr><td className="bp__counts-label">{t('Прочность')}</td><td className="bp__counts-n" data-tip={t('Общее здоровье корабля — сумма вкладов блоков; урон по любому блоку и объекту идёт в него')} data-tip-pos="left">{formatNum(boat.health)} HP</td></tr>
                    {boat.bow && <tr><td className="bp__counts-label">{t('Сопротивление воде')}</td><td className="bp__counts-n" data-tip={t('При ходе носом вперёд: лобовая ширина корпуса {w} м. Диапазон {min}–{max}: ширина до {minW} м даёт минимум, от {maxW} м — максимум. Нос по штурвалу', { w: boat.bow.width.toFixed(1), min: DRAG_MIN, max: DRAG_MAX, minW: DRAG_MIN_WIDTH, maxW: DRAG_MAX_WIDTH }) + (boat.hasWheel ? '' : t(' (штурвала нет, нос по оси X)'))} data-tip-pos="left">{boat.bow.drag.toFixed(2)} · {boat.bow.width.toFixed(1)} {t('м')}</td></tr>}
                    <tr><td className="bp__counts-label">{t('Блоков')}</td><td className="bp__counts-n">{t('{n} из {max}', { n: boat.blocks, max: MAX_BLOCKS })}</td></tr>
                  </tbody>
                </table>
                <div className="bp__section-title">{t('Скорость хода')}</div>
                <table className="bp__counts">
                  <tbody>
                    <RunRow title={t('Паруса ×{n}', { n: boat.count['sail'] ?? 0 })} run={boat.sails} mass={boat.mass} />
                    <RunRow title={t('Моторы ×{n}', { n: boat.count['small-engine'] ?? 0 })} run={boat.engines} mass={boat.mass} />
                    <RunRow title={t('Паруса и моторы')} run={boat.full} mass={boat.mass} />
                    <RunRow title={t('Задний ход')} run={boat.reverse} mass={boat.mass} />
                    {boat.full && <tr><td className="bp__counts-label">{t('Увод на полном ходу')}</td><td className="bp__counts-n" data-tip={t('Паруса и моторы не на оси корабля разворачивают его вокруг центра масс (центр габарита блоков). В игре плечо паруса — {sail}% расстояния до центра, мотора — {engine}%. Процент — сколько штурвала держать, чтобы идти прямо; больше 100% — не удержать. Инерция корабля посчитана приближённо по блокам', { sail: SAIL_LEVER * 100, engine: ENGINE_LEVER * 100 })} data-tip-pos="left">{boat.full.yaw ? yawText(boat.full.yaw) : t('идёт прямо')}</td></tr>}
                  </tbody>
                </table>
                {boat.fuelPerMinute > 0 && <p className="cost__note">{t('Моторы жгут {m} топлива в минуту, {h} в час.', { m: formatNum(boat.fuelPerMinute), h: formatNum(boat.fuelPerMinute * 60) })}</p>}
                <p className="cost__note">{t('Установившаяся скорость: min(тяга / масса, 13 м/с²) / сопротивление, не выше {max} м/с. Сопротивление растёт с лобовой шириной корпуса: клин из треугольных корпусов на носу его снижает. У берега и на мели предел падает до {shallow} м/с. Нос — по штурвалу', { max: VELOCITY_MAX, shallow: (VELOCITY_MAX * SHALLOW_FACTOR).toFixed(1) })}{boat.hasWheel ? '' : t(' (штурвала нет, нос по оси X)')}.</p>
                <ul className="boat__checks">
                  {boat.checks.map(c => <li key={c.text} className={c.ok ? 'boat__check--ok' : 'boat__check--bad'}>{c.ok ? '✓' : '✗'} {c.text}</li>)}
                </ul>
                {boat.blocked.size > 0 && (
                  <ul className="boat__checks">
                    {[...boat.blocked].map(([id, b]) => <li key={id} className="boat__check--bad">{t('Парус «{id}»: {why}', { id, why: describeBlock(b) })}</li>)}
                  </ul>
                )}
                <p className="cost__note">{t('Парус тянет, только если ему ничего не мешает сзади: из двух точек на высоте 3.4 и 4.7 м назад на 2 м проверяется сфера радиусом 0.5 м, и сверху не должно быть пола или крыши. Заслонённый парус в сцене со стрелкой красного цвета, в скорости он не учитывается.')}</p>
                <div className="bp__section-title">{t('Стоимость постройки')}</div>
                <div className="cost__row">
                  {BOAT_RES_KEYS.filter(k => boat.build[k] > 0).map(k => (
                    <span key={k} className="cost__res" title={BOAT_RES_LABELS[k]}><img src={BOAT_RES_ICONS[k]} alt="" />{formatNum(boat.build[k])}</span>
                  ))}
                </div>
                <p className="cost__note">{t('Блок стоит 300 дерева и 15 топлива × множитель формы, объекты — по рецепту крафта. Сама верфь: {cost}.', { cost: BOAT_RES_KEYS.filter(r => STATION_COST[r]).map(r => `${STATION_COST[r]} ${BOAT_RES_LABELS[r].toLowerCase()}`).join(' + ') })}</p>
                <p className="cost__note">{t('Распад: готовый корабль начинает гнить через {start} ч без использования и теряет всё здоровье за {full} ч; под крышей не гниёт.', { start: DECAY_START_HOURS, full: DECAY_HOURS })}</p>
              </section>
            )}

            {air && (
              <section className="cost boat">
                <div className="bp__section-title">{t('Дирижабль')}</div>
                <table className="bp__counts">
                  <tbody>
                    <tr><td className="bp__counts-label">{t('Вес блоков')}</td><td className="bp__counts-n" data-tip={t('Сумма масс блоков как у корабля: потолок и стена 100 кг, треугольные и низкие — 50 кг; объекты вес не добавляют')} data-tip-pos="left">{formatNum(air.weight)} {t('кг')}</td></tr>
                    <tr><td className="bp__counts-label">{t('Подъёмная сила')}</td><td className="bp__counts-n" data-tip={t('Шаров {n} × {lift} кг. В игре дирижаблей нет: сила шара — допущение редактора, в клиенте игры её нет', { n: air.balloons, lift: formatNum(BALLOON_LIFT) })} data-tip-pos="left">{formatNum(air.lift)} {t('кг')}</td></tr>
                    <tr><td className="bp__counts-label">{t('Запас')}</td><td className={`bp__counts-n${air.spare < 0 ? ' boat__check--bad' : ''}`} data-tip={air.spare >= 0 ? t('Столько ещё блоков по весу можно добавить, и дирижабль взлетит') : t('Не хватает подъёмной силы: добавь шаров или убери блоки')} data-tip-pos="left">{air.spare >= 0 ? '+' : ''}{formatNum(air.spare)} {t('кг')}</td></tr>
                    <tr><td className="bp__counts-label">{t('Прочность')}</td><td className="bp__counts-n">{formatNum(air.health)} HP</td></tr>
                    <tr><td className="bp__counts-label">{t('Сопротивление воздуху')}</td><td className="bp__counts-n" data-tip={t('Лобовая ширина {w} м вместе с куполами шаров, нос по штурвалу. Диапазон {min}–{max}', { w: air.width.toFixed(1), min: DRAG_MIN, max: DRAG_MAX })} data-tip-pos="left">{air.drag.toFixed(2)} · {air.width.toFixed(1)} {t('м')}</td></tr>
                    <tr><td className="bp__counts-label">{t('Блоков')}</td><td className="bp__counts-n">{t('{n} из {max}', { n: air.blocks, max: MAX_BLOCKS })}</td></tr>
                  </tbody>
                </table>
                <div className="bp__section-title">{t('Скорость хода')}</div>
                <table className="bp__counts">
                  <tbody>
                    <RunRow title={t('Вперёд, пропеллеров ×{n}', { n: air.engines })} run={air.ahead} mass={Math.max(air.weight, 1)} />
                    <RunRow title={t('Назад')} run={air.reverse} mass={Math.max(air.weight, 1)} />
                    {air.ahead && <tr><td className="bp__counts-label">{t('Увод на полном ходу')}</td><td className="bp__counts-n" data-tip={t('Пропеллеры не на оси разворачивают дирижабль вокруг центра габарита, плечо как у мотора корабля — {p}% расстояния', { p: ENGINE_LEVER * 100 })} data-tip-pos="left">{air.ahead.yaw ? yawText(air.ahead.yaw) : t('идёт прямо')}</td></tr>}
                  </tbody>
                </table>
                {air.fuelPerMinute > 0 && <p className="cost__note">{t('Двигатели жгут {m} топлива в минуту, {h} в час.', { m: formatNum(air.fuelPerMinute), h: formatNum(air.fuelPerMinute * 60) })}</p>}
                <p className="cost__note">{t('Скорость: min(тяга / вес, {acc} м/с²) / сопротивление, не выше {max} м/с. Купола шаров широкие и сильно тормозят. Пропеллер толкает по синей стрелке, задний ход — вдвое слабее.', { acc: AIR_MAX_ACCEL, max: AIR_VELOCITY_MAX })}</p>
                <ul className="boat__checks">
                  {air.checks.map(c => <li key={c.text} className={c.ok ? 'boat__check--ok' : 'boat__check--bad'}>{c.ok ? '✓' : '✗'} {c.text}</li>)}
                </ul>
                {air.clashes.size > 0 && (
                  <ul className="boat__checks">
                    {[...air.clashes].map(([id, c]) => <li key={id} className="boat__check--bad">{t('Шар «{id}»: {why}', { id, why: describeBalloonClash(c) })}</li>)}
                  </ul>
                )}
                <div className="bp__section-title">{t('Стоимость постройки')}</div>
                <div className="cost__row">
                  {BOAT_RES_KEYS.filter(k => air.build[k] > 0).map(k => (
                    <span key={k} className="cost__res" title={BOAT_RES_LABELS[k]}><img src={BOAT_RES_ICONS[k]} alt="" />{formatNum(air.build[k])}</span>
                  ))}
                </div>
                <p className="cost__note">{t('Блоки — по ценам корабельных, двигатель — как лодочный мотор. Шары в стоимость не входят: у воздушного шара в игре нет рецепта крафта.')}</p>
              </section>
            )}

            {cost && (
              <section className="cost">
                <div className="bp__section-title">{t('Стоимость постройки')}</div>
                <div className="cost__row">
                  {RESOURCE_KEYS.filter(k => cost.build[k] > 0).map(k => (
                    <span key={k} className="cost__res" title={RES_LABELS[k]}><img src={RES_ICONS[k]} alt="" />{formatNum(cost.build[k])}</span>
                  ))}
                </div>
                {objectsCost && (
                  <>
                    <div className="bp__section-title">{t('Объекты')}</div>
                    <div className="cost__row">
                      {BOAT_RES_KEYS.filter(k => (objectsCost[k] ?? 0) > 0).map(k => (
                        <span key={k} className="cost__res" title={BOAT_RES_LABELS[k]}><img src={BOAT_RES_ICONS[k]} alt="" />{formatNum(objectsCost[k]!)}</span>
                      ))}
                    </div>
                  </>
                )}
                <div className="bp__section-title">{t('Содержание')} <UpkeepDays upkeep={cost.upkeep} /></div>
                <div className="cost__row">
                  {RESOURCE_KEYS.filter(k => cost.upkeep[k] > 0).map(k => (
                    <span key={k} className="cost__res" title={RES_LABELS[k]}><img src={RES_ICONS[k]} alt="" />{formatNum(Math.ceil(cost.upkeep[k]))}</span>
                  ))}
                </div>
                <p className="cost__note">{t('Ставка {rate} % от стоимости за {n} {blocks} (брекеты игры: 15 по 10 %, 50 по 15 %, 125 по 20 %, дальше 33.3 %), один игрок; шкаф и дроп-боксы не учитываются.', { rate: (cost.rate * 100).toFixed(1), n: cost.count, blocks: plural(cost.count, ['блок', 'блока', 'блоков'], ['block', 'blocks']) })}</p>
              </section>
            )}
            {ioSim && <IOPanel sim={ioSim} />}
          </aside>
        </div>

        <div className="bp__center">
          <div className="bp__viewer">
            <Viewer3D water={isBoat && !isAirship} sky={isAirship} resolved={resolved} mode={cameraMode} raid={raidView} raidPlay={raidActive ? raidPlay : 0} frameKey={current?.id ?? 'local'} editor={editor} showSockets={showSockets} fov={fov} showPrivilege={showPrivilege && hasCupboard} showSprinklers={showSprinklers} showCupboard={showCupboard} />
            <div className="bp__camera">
              <ViewSettings
                camera={cameraMode}
                setCamera={setCameraMode}
                fov={fov}
                fovRange={FOV}
                setFov={changeFov}
                toggles={[
                  { label: t('Зоны строительства'), hint: t('Привилегия шкафа: 16 м от блоков здания со шкафом'), on: showPrivilege, set: setShowPrivilege, muted: hasCupboard ? undefined : t('нет шкафа') },
                  { label: t('Подсветка шкафа'), hint: t('Шкаф зелёным сквозь стены'), on: showCupboard, set: setShowCupboard, muted: hasCupboard ? undefined : t('нет шкафа') },
                  { label: t('Зоны полива'), hint: t('Разбрызгиватель поливает в {r} м · клавиша E', { r: SPRINKLER_RADIUS }), on: showSprinklers, set: setShowSprinklers, muted: hasSprinklers ? undefined : t('нет разбрызгивателей') },
                  { label: t('Сокеты'), hint: t('Зелёным — куда встанет блок, ярче — выбранный'), on: showSockets, set: setShowSockets },
                ]}
              />
            </div>
            {tool === 'deploy' && (() => {
              const groups = isAirship ? AIRSHIP_DEPLOY_GROUPS : isBoat ? DECK_GROUPS : HOUSE_DEPLOY_GROUPS;
              const active = isAirship ? airGroup : isBoat ? deckGroup : houseGroup;
              const choose = isAirship ? setAirGroup : isBoat ? setDeckGroup : setHouseGroup;
              return (
                <div className="deck-palette" role="group" aria-label={isBoat ? t('Объекты на палубу') : t('Объекты')}>
                  <div className="deck-palette__tabs">
                    {groups.map(g => (
                      <button key={g.group} type="button" className={`deck-palette__tab${g.group === active ? ' deck-palette__tab--active' : ''}`} onClick={() => choose(g.group)}>{g.group}</button>
                    ))}
                  </div>
                  <div className="deck-palette__items">
                    {(groups.find(g => g.group === active) ?? groups[0]).kinds.map(k => (
                      <button key={k} type="button" className={`deck-palette__item${k === deployKind ? ' deck-palette__item--active' : ''}`} onClick={() => setDeployKind(k)} data-tip={KIND_LABELS[k]} aria-label={KIND_LABELS[k]} aria-pressed={k === deployKind}>
                        <img src={`/icons/items/${DEPLOY_ICONS[k]}.webp`} alt="" />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}
            <div className="hotbar" role="group" aria-label={t('Инструменты')}>
              {([['build', t('Строительный план'), KIND_LABELS[buildKind]], ['hammer', t('Киянка'), t('Киянка')], ['deploy', t('Объект'), KIND_LABELS[deployKind]], ['wire', t('Провод и шланг'), t('Провод')]] as [EditorTool, string, string][]).map(([id, label, sub], i) => (
                <button key={id} type="button" className={`hotbar__slot${tool === id ? ' hotbar__slot--active' : ''}`} onClick={() => setTool(cur => (cur === id ? 'view' : id))} aria-pressed={tool === id} aria-label={label}>
                  <span className="hotbar__key">{i + 1}</span>
                  <ToolIcon tool={id} />
                  <span className="hotbar__sub">{sub}</span>
                </button>
              ))}
            </div>
            <div className="bp__hint">
              {tool === 'build' && t('ЛКМ — поставить · зажать ПКМ — выбрать блок · R — другой вариант · средняя кнопка — сдвиг камеры')}
              {tool === 'hammer' && t('Наведи на блок · зажать ПКМ — апгрейд или снос · R — снести · средняя кнопка — сдвиг камеры')}
              {tool === 'view' && t('Просмотр: ЛКМ по двери — открыть или закрыть · 1 / 2 / 3 / 4 — взять инструмент · средняя кнопка — сдвиг камеры')}
              {tool === 'wire' && t('ЛКМ по выходу или входу — начать, по стенам и полу — точки крепления, по слоту другого объекта — подключить · ЛКМ по занятому слоту — отсоединить · ПКМ или Esc — отменить')}
              {tool === 'deploy' && (isBoat
                ? t('ЛКМ — поставить · объект — в палитре над панелью или зажатой ПКМ · R — повернуть на 45° от курса · средняя кнопка — сдвиг камеры')
                : t('ЛКМ — поставить · объект — в палитре над панелью или зажатой ПКМ · R — повернуть (шкаф, мебель, люк в раме пола) или сменить направление дроп-бокса · средняя кнопка — сдвиг камеры'))}
            </div>
          </div>
        </div>

      </div>
      <GradeDialog
        open={gradeOpen}
        blueprint={blueprint}
        kindLabels={KIND_LABELS}
        gradeLabels={GRADE_TITLES}
        onClose={() => setGradeOpen(false)}
        onApply={(r: Regrade) => {
          if (!blueprint) return;
          const n = regradeTargets(blueprint, r).length;
          applyDoc(regradeElements(blueprint, r));
          setGradeOpen(false);
          setStatus({ text: t('Материал изменён у блоков: {n}', { n }) });
        }}
      />
    </section>
  );
};

export default BlueprintSection;
