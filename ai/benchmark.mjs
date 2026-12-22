import fs from 'node:fs';
import { benchmarkSearch } from './autotune.mjs';

const result=benchmarkSearch({
  seeds:[11,23,47,89,131,173,211,257,307,359],
  maxPly:120,
  nodeLimit:1800,
  jobs:['none','none']
});
const report={generatedAt:new Date().toISOString(),configuration:{
  players:2,seeds:10,games:result.games,maxPly:120,nodeLimit:1800,
  baseline:'depth 1 (one-ply)',candidate:'depth 2 (two-ply)',
  seatSwapped:true
},...result};
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/search-benchmark.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({
  games:report.games,pairedSeeds:report.pairedSeeds,
  candidateScore:report.candidateScore,baselineScore:report.baselineScore,
  scoreDelta:report.scoreDelta,draws:report.draws,
  candidateMetrics:report.candidateMetrics,baselineMetrics:report.baselineMetrics,
  elapsedMs:report.elapsedMs
},null,2));
