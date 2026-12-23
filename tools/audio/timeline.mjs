#!/usr/bin/env node
/** Print loudness over time from a report: node tools/audio/timeline.mjs <report.json> [name-filter] */
import { readFileSync } from 'node:fs';
const [file, only = ''] = process.argv.slice(2);
for (const r of JSON.parse(readFileSync(file, 'utf8'))) {
  if (!only.split(',').some((o) => r.name.includes(o))) continue;
  const line = [];
  for (let i = 0; i < r.blocks.length; i += 20)
    line.push(Math.round(Math.max(...r.blocks.slice(i, i + 20))));
  console.log(`${r.name} (loudest 400 ms in each 2 s): ${line.join(' ')}`);
  console.log(`   ${r.captions.map(([t, c]) => `${t} ${c}`).join(' | ')}`);
}
