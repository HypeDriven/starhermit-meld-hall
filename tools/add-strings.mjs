// Adds translated keys to assets/strings.json (and drops stale ones with --drop KEY).
//   node tools/add-strings.mjs tools/strings-batch.json
// The batch maps an English key to { en, es, de, fr, pt, it, ja, zh, nl }; every locale takes its language's text
// (regional variants share their parent's; es-ES, en-GB and fr-CA take the parent unless the batch gives them);
// locales whose language is not in the batch fall back to English.
import { readFileSync, writeFileSync } from 'node:fs';
const file = new URL('../assets/strings.json', import.meta.url);
const tables = JSON.parse(readFileSync(file, 'utf8'));
const lang = (loc) => {
  const [l, r] = loc.split('-');
  if (l === 'zh' || l === 'yue') return 'zh';
  if (['en', 'es', 'de', 'fr', 'pt', 'it', 'ja', 'nl'].includes(l)) return l;
  return 'en';
};
const arg = process.argv[2];
if (arg === '--drop') { for (const k of process.argv.slice(3)) for (const t of Object.values(tables)) delete t[k]; }
else {
  const batch = JSON.parse(readFileSync(arg, 'utf8'));
  for (const [key, tr] of Object.entries(batch)) for (const loc of Object.keys(tables)) {
    tables[loc][key] = tr[loc] ?? tr[lang(loc)] ?? tr.en;
  }
}
writeFileSync(file, JSON.stringify(tables));
