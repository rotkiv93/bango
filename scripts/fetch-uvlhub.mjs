/**
 * Downloads the feature models of some UVLHub datasets (published on Zenodo) into a folder, to try the UVL support of the feature metamodel on
 * real models:
 *
 *   node scripts/fetch-uvlhub.mjs <folder>
 *   UVLHUB_DIR=<folder> npx vitest run packages/renderer/test/uvlhub.test.ts
 *
 * About 16 MB: the complete SPLOT dataset (1291 models), CDL (116), BusyBox (37) and the Xiaomi Mi Band SPL (27). The files are data: they are
 * only read. Needs `unzip`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const target = process.argv[2];
if (!target) { console.error('usage: fetch-uvlhub.mjs <folder>'); process.exit(2); }

const DATASETS = { splot: 12697473, cdl: 12697319, busybox: 12697381, miband: 13948318 };
const get = async url => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res;
};

for (const [name, id] of Object.entries(DATASETS)) {
  const dir = join(target, name);
  mkdirSync(dir, { recursive: true });
  const record = await (await get(`https://zenodo.org/api/records/${id}`)).json();
  for (const file of record.files) {
    const path = join(dir, file.key.replaceAll(':', '_'));
    writeFileSync(path, Buffer.from(await (await get(file.links.self)).arrayBuffer()));
    if (path.endsWith('.zip')) execFileSync('unzip', ['-q', '-o', path, '-x', '__MACOSX/*', '-d', join(dir, 'unzipped')]);
  }
  console.log(`${name}: ${record.files.length} file(s) from zenodo ${id}`);
}
