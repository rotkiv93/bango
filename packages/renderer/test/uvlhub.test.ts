// @vitest-environment happy-dom
// The feature metamodel's UVL support, tried on the models of UVLHub. Needs them downloaded (scripts/fetch-uvlhub.mjs) and UVLHUB_DIR set.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadVisualizations } from '../src/index.js';
import { loadSeed } from '../../../test-support/seed.js';

const dir = process.env.UVLHUB_DIR;
interface Tree { root: { name: string; groups: { features: Tree['root'][] }[] }; constraints: unknown[] }
interface Format { print(tree: Tree): string; parse(text: string): Tree }

const files: string[] = [];
const walk = (d: string) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (p.includes('__MACOSX')) continue;
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.uvl')) files.push(p);
  }
};
if (dir && existsSync(dir)) walk(dir);

describe.skipIf(!files.length)('UVL on the models of UVLHub', () => {
  const viz = loadVisualizations(loadSeed().visualizations.featuremodel);
  const { uvl } = viz.find(v => v.id === 'uvl')!['formats' as never] as { uvl: Format };

  it('reads every one of them', () => {
    const failures: string[] = [];
    for (const file of files) { try { uvl.parse(readFileSync(file, 'utf8')); } catch (e) { failures.push(`${file}: ${(e as Error).message}`); } }
    expect(failures.slice(0, 5)).toEqual([]);
  });

  it('prints each one so that it reads back the same', () => {
    const changed = files.filter(file => { const tree = uvl.parse(readFileSync(file, 'utf8')); return JSON.stringify(uvl.parse(uvl.print(tree))) !== JSON.stringify(tree); });
    expect(changed.slice(0, 5)).toEqual([]);
  });
});
