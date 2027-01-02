import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const bundlePath = 'web/v10.html.gz.b64';
const outputPath = process.argv[2] ?? '_site/web/index.html';
const encoded = fs.readFileSync(bundlePath, 'utf8').trim();
const html = gunzipSync(Buffer.from(encoded, 'base64')).toString('utf8');
const open = '<script type="module">';
const start = html.indexOf(open);
const end = html.indexOf('</script>', start);
if (start < 0 || end < 0) throw new Error('v10 browser module script was not found');

let source = html.slice(start + open.length, end);
const engineImport = "import { choose as provisionalChoose, chooseShot as provisionalChooseShot } from '../ai/autotune.mjs';";
const policyImport = "import { setLearnedPolicy } from '../ai/policy.mjs';";
if (!source.includes(engineImport)) throw new Error('Expected AI engine import was not found');
if (!source.includes(policyImport)) source = source.replace(engineImport, engineImport + '\n' + policyImport);

const loaderMarker = '// LOAD_PERSISTED_MOVE_POLICY';
if (!source.includes(loaderMarker)) {
  const loader = [
    loaderMarker,
    'try {',
    "  const policyUrl = new URL('../ai/policy.json', document.baseURI);",
    "  const response = await fetch(policyUrl, { cache: 'no-store' });",
    '  if (response.ok) {',
    '    const learnedPolicy = await response.json();',
    '    setLearnedPolicy(learnedPolicy);',
    "    console.info('[AI] learned move policy loaded:', Object.keys(learnedPolicy).length, 'entries');",
    '  } else {',
    "    console.warn('[AI] learned move policy unavailable; using evaluation-only search.');",
    '  }',
    '} catch (error) {',
    "  console.warn('[AI] learned move policy could not be loaded; using evaluation-only search.', error);",
    '}'
  ].join('\n');
  source = source.replace('const COLORS=', loader + '\nconst COLORS=');
}
if (!source.includes(policyImport) || !source.includes(loaderMarker) || !source.includes('fetch(policyUrl')) {
  throw new Error('Policy integration did not apply completely');
}
const outputHtml = html.slice(0, start + open.length) + source + html.slice(end);
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, outputHtml);
console.log('Integrated persisted move policy into browser runtime:', outputPath);
