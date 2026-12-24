import fs from 'node:fs';
import { runMatch, DEFAULT_WEIGHTS } from './autotune.mjs';

const seeds=Array.from({length:40},(_,i)=>211+i*71);
const configs={depth2:{quiescenceDepth:2},depth3:{quiescenceDepth:3}};
const rows=Object.fromEntries(Object.keys(configs).map(k=>[k,{games:0,score:0,wins:0,losses:0,draws:0,moves:0,nodes:0,qNodes:0,elapsedMs:0,depthTotal:0}]));
const pairs=[];
for(const seed of seeds){
  for(const swap of [false,true]){
    const a={depth:3,nodeLimit:1800,quiescenceEnabled:true,...(swap?configs.depth2:configs.depth3)};
    const b={depth:3,nodeLimit:1800,quiescenceEnabled:true,...(swap?configs.depth3:configs.depth2)};
    const r=runMatch({weightsA:DEFAULT_WEIGHTS,weightsB:DEFAULT_WEIGHTS,seed,maxPly:120,
      searchOptionsA:a,searchOptionsB:b});
    const p3=swap?1:0,p2=1-p3;
    const scores={depth3:p3===0?r.scoreA:r.scoreB,depth2:p2===0?r.scoreA:r.scoreB};
    for(const name of ['depth2','depth3']){
      const score=scores[name],metric=r.metrics[name==='depth2'?p2:p3],row=rows[name];
      row.games++;row.score+=score;row.wins+=score===1?1:0;row.losses+=score===0?1:0;row.draws+=score===.5?1:0;
      row.moves+=metric.moves;row.nodes+=metric.nodes;row.qNodes+=metric.quiescenceNodes;row.elapsedMs+=metric.elapsedMs;
    }
    pairs.push({seed,swap,depth2:scores.depth2,depth3:scores.depth3,plies:r.plies,draw:r.draw});
  }
}
const summary={};
for(const [name,x] of Object.entries(rows))summary[name]={...x,score:x.score/x.games,averageMsPerMove:x.moves?x.elapsedMs/x.moves:0,averageNodesPerMove:x.moves?x.nodes/x.moves:0,averageQuiescenceNodesPerMove:x.moves?x.qNodes/x.moves:0,averageCompletedDepth:x.moves?x.depthTotal/x.moves:0};
const report={generatedAt:new Date().toISOString(),configuration:{pairedSeeds:seeds.length,gamesPerAgent:seeds.length*2,searchDepth:3,nodeLimit:1800,maxPly:120,seatSwapped:true,comparison:'quiescence depth 2 vs 3'},summary,pairs};
fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/quiescence-depth-benchmark.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({configuration:report.configuration,summary},null,2));
