// Recomputes the merged files of a results directory from its passes: http.json from
// http-pass-<n>.json and headroom.json from headroom-pass-<n>.json (the median of every value,
// each pass's value under `passes`), compute.json from compute-pass-<n>.json (every run kept).
// `make research MODE=full` writes the same files; this script checks or redoes the merge.
//
//   node benchmarks/merge-passes.mjs results/reference/<dir>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { mergeCompute, mergePasses } from './lib/passes.mjs';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: merge-passes.mjs <results directory>');
  process.exit(2);
}
const passes = (prefix) =>
  readdirSync(dir)
    .filter((f) => new RegExp(`^${prefix}-pass-\\d+\\.json$`).test(f))
    .sort((x, y) => Number(x.match(/\d+/)[0]) - Number(y.match(/\d+/)[0]))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const write = (name, data) => writeFileSync(join(dir, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);

const http = passes('http');
if (!http.length) throw new Error(`${dir}: no http-pass-<n>.json files`);
const order = Object.keys(http[0].backends);
write('http', mergePasses(http, order, http.map((r) => Object.keys(r.backends))));
const head = passes('headroom');
if (head.length) write('headroom', mergePasses(head, Object.keys(head[0].backends), head.map((r) => Object.keys(r.backends))));
const compute = passes('compute');
if (compute.length) write('compute', mergeCompute(compute, order));
console.log(`merged ${http.length} HTTP passes${head.length ? `, ${head.length} headroom checks` : ''}${compute.length ? `, ${compute.length} compute runs` : ''}${existsSync(join(dir, 'http.json')) ? '' : ''}`);
