/**
 * Разбор и проверка документа: JSON → схема (ajv) → структурные правила и геометрия.
 */
import Ajv2020 from 'ajv/dist/2020.js';
import type { ErrorObject } from 'ajv';
import schema from '../../docs/blueprint/schema/blueprint.schema.json' with { type: 'json' };
import { isLegacy, resolveBlueprint, upgradeLegacy } from './geometry.ts';
import { privilegeIssues } from './privilege.ts';
import type { Blueprint, Issue, LegacyBlueprint, Resolved } from './types.ts';
import { t } from '../i18n/index.ts';

const ajv = new Ajv2020({ strict: true, strictRequired: false, validateFormats: false, allErrors: true });
const validateSchema = ajv.compile<Blueprint | LegacyBlueprint>(schema);

export interface LoadResult {
  blueprint: Blueprint | null;
  resolved: Resolved | null;
  issues: Issue[];
}

function schemaIssue(e: ErrorObject): Issue {
  const path = e.instancePath || '/';
  return { code: 'SCHEMA', level: 'error', message: t('{path}: {e}', { path, e: e.message ?? t('неверное значение') }) };
}

/** Проверить уже разобранный объект. */
export function loadBlueprint(data: unknown): LoadResult {
  if (!validateSchema(data)) {
    const issues = (validateSchema.errors ?? []).slice(0, 20).map(schemaIssue);
    return { blueprint: null, resolved: null, issues };
  }
  let blueprint: Blueprint;
  if (isLegacy(data)) {
    const up = upgradeLegacy(data);
    if (!up.blueprint) return { blueprint: null, resolved: null, issues: up.issues };
    blueprint = up.blueprint;
  } else {
    blueprint = data;
  }
  const { resolved, issues } = resolveBlueprint(blueprint);
  const hasErrors = issues.some(i => i.level === 'error');
  if (!hasErrors) issues.push(...privilegeIssues(resolved));
  return { blueprint, resolved: hasErrors ? null : resolved, issues };
}

/** Разобрать текст файла. */
export function parseBlueprint(text: string): LoadResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return {
      blueprint: null, resolved: null,
      issues: [{ code: 'JSON', level: 'error', message: t('Файл не является корректным JSON: {e}', { e: (e as Error).message }) }],
    };
  }
  return loadBlueprint(data);
}
