import fs from 'node:fs';
import { runMatch, choose, move, DEFAULT_WEIGHTS } from './autotune.mjs';
import { createGame } from './engine.mjs';

const seeds=Array.from({length:40},(_,i)=>101+i*53);
const conditions={enabled:{score:0,games:0,wins:0,losses:0,draws:0,moves:0,nodes:0,qNodes:0,elapsedMs:0},disabled:{score:0,games:0,wins:0,losses:0,draws:0,moves:0,nodes:0,qNodes:0,elapsedMs:0}};
const pairs=[];
for(const seed of seeds){
  for(const swap of [false,true]){
    const results={};
    for(const [name,enabled] of [['enabled',true],['disabled',false]]){
      const options={depth:3,nodeLimit:1800,quiescenceEnabled:enabled};
      const r=runMatch({weightsA:DEFAULT_WEIGHTS,weightsB:DEFAULT_WEIGHTS,seed,maxPly:120,
        searchOptionsA:swap?{...options}:options,searchOptionsB:swap?options:{...options}});
      // Candidate is player 0 without swap and player 1 with swap.
      const candidate=swap?r.scoreB:r.scoreA;
      const metric=r.metrics[swap?1:0];
      const row=conditions[name];row.games++;row.score+=candidate;
      row.wins+=candidate===1?1:0;row.losses+=candidate===0?1:0;row.draws+=candidate===.5?1:0;
      row.moves+=metric.moves;row.nodes+=metric.nodes;row.qNodes+=metric.quiescenceNodes;
      row.elapsedMs+=metric.elapsedMs;
      results[name]=candidate;
    }
    pairs.push({seed,swap,enabled:results.enabled,disabled:results.disabled});
  }
}
const summary={};
for(const [name,x] of Object.entries(conditions))summary[name]={...x,score:x.score/x.games,averageMsPerMove:x.moves?x.elapsedMs/x.moves:0,averageNodesPerMove:x.moves?x.nodes/x.moves:0,averageQuiescenceNodesPerMove:x.moves?x.qNodes/x.moves:0};
const report={generatedAt:new Date().toISOString(),configuration:{pairedSeeds:seeds.length,gamesPerCondition:seeds.length*2,depth:3,nodeLimit:1800,maxPly:120,seatSwapped:true},summary,pairs};
fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/quiescence-ablation.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({configuration:report.configuration,summary},null,2));
