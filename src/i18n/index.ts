import ui from './en/ui.ts';
import viewer from './en/viewer.ts';
import blueprint from './en/blueprint.ts';
import raid from './en/raid.ts';
import docs from './en/docs.ts';

export type Lang = 'ru' | 'en';

export const LANGS: { id: Lang; label: string }[] = [
  { id: 'ru', label: 'RU' },
  { id: 'en', label: 'EN' },
];

const KEY = 'lang';

export const EN: Readonly<Record<string, string>> = { ...docs, ...raid, ...blueprint, ...viewer, ...ui };

function initial(): Lang {
  try {
    const saved = globalThis.localStorage?.getItem(KEY);
    if (saved === 'ru' || saved === 'en') return saved;
    const nav = globalThis.navigator?.language;
    if (typeof window !== 'undefined' && nav) return nav.toLowerCase().startsWith('ru') ? 'ru' : 'en';
  } catch {
    return 'ru';
  }
  return 'ru';
}

export const LANG: Lang = initial();

export const isEn = LANG === 'en';

export const LOCALE = isEn ? 'en-US' : 'ru-RU';

export function setLang(lang: Lang): void {
  if (lang === LANG) return;
  try { localStorage.setItem(KEY, lang); } catch { return; }
  window.location.reload();
}

export function t(s: string, vars?: Record<string, string | number>): string {
  const out = isEn ? EN[s] || s : s;
  if (!vars) return out;
  return out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export function plural(n: number, ru: [string, string, string], en: [string, string]): string {
  if (isEn) return Math.abs(n) === 1 ? en[0] : en[1];
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return ru[2];
  if (b === 1) return ru[0];
  if (b >= 2 && b <= 4) return ru[1];
  return ru[2];
}
