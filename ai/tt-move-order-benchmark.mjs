import fs from 'node:fs';
import { runMatch, DEFAULT_WEIGHTS } from './autotune.mjs';

const seeds=Array.from({length:20},(_,i)=>307+i*83);
const configs={ttMoveOrderingOn:{transpositionMoveOrdering:true},ttMoveOrderingOff:{transpositionMoveOrdering:false}};
const rows=Object.fromEntries(Object.keys(configs).map(k=>[k,{games:0,score:0,positionAdjustedScore:0,finalAdvantage:0,wins:0,losses:0,draws:0,unfinished:0,moves:0,nodes:0,qNodes:0,ttMoveOrders:0,elapsedMs:0}]));
const pairs=[];
for(const seed of seeds){
  for(const swap of [false,true]){
    const on={depth:3,nodeLimit:1800,quiescenceDepth:2,...(swap?configs.ttMoveOrderingOff:configs.ttMoveOrderingOn)};
    const off={depth:3,nodeLimit:1800,quiescenceDepth:2,...(swap?configs.ttMoveOrderingOn:configs.ttMoveOrderingOff)};
    const r=runMatch({weightsA:DEFAULT_WEIGHTS,weightsB:DEFAULT_WEIGHTS,seed,maxPly:300,
      searchOptionsA:on,searchOptionsB:off});
    const onPlayer=swap?1:0,offPlayer=1-onPlayer;
    const scores={ttMoveOrderingOn:onPlayer===0?r.scoreA:r.scoreB,ttMoveOrderingOff:offPlayer===0?r.scoreA:r.scoreB};
    const adjusted={ttMoveOrderingOn:onPlayer===0?r.positionAdjustedScoreA:r.positionAdjustedScoreB,
      ttMoveOrderingOff:offPlayer===0?r.positionAdjustedScoreA:r.positionAdjustedScoreB};
    const advantage={ttMoveOrderingOn:onPlayer===0?r.finalAdvantageA:r.finalAdvantageB,
      ttMoveOrderingOff:offPlayer===0?r.finalAdvantageA:r.finalAdvantageB};
    for(const name of Object.keys(configs)){
      const score=scores[name],metric=r.metrics[name==='ttMoveOrderingOn'?onPlayer:offPlayer],row=rows[name];
      row.games++;row.score+=score;row.positionAdjustedScore+=adjusted[name];row.finalAdvantage+=advantage[name];row.wins+=score===1?1:0;row.losses+=score===0?1:0;row.draws+=score===.5?1:0;row.unfinished+=r.draw?1:0;
      row.moves+=metric.moves;row.nodes+=metric.nodes;row.qNodes+=metric.quiescenceNodes;
      row.ttMoveOrders+=metric.transpositionMoveOrders;row.elapsedMs+=metric.elapsedMs;
    }
    pairs.push({seed,swap,ttMoveOrderingOn:scores.ttMoveOrderingOn,ttMoveOrderingOff:scores.ttMoveOrderingOff,plies:r.plies,draw:r.draw});
  }
}
const summary={};
for(const [name,x] of Object.entries(rows))summary[name]={...x,score:x.score/x.games,positionAdjustedScore:x.positionAdjustedScore/x.games,averageFinalAdvantage:x.finalAdvantage/x.games,averageMsPerMove:x.moves?x.elapsedMs/x.moves:0,averageNodesPerMove:x.moves?x.nodes/x.moves:0,averageQuiescenceNodesPerMove:x.moves?x.qNodes/x.moves:0,averageTtMoveOrdersPerMove:x.moves?x.ttMoveOrders/x.moves:0};
const report={generatedAt:new Date().toISOString(),configuration:{pairedSeeds:seeds.length,gamesPerAgent:seeds.length*2,searchDepth:3,nodeLimit:1800,quiescenceDepth:2,maxPly:300,positionScale:40,positionAdjustedScore:'terminal outcomes remain 1/0.5/0; games reaching maxPly use 0.5 + 0.5*tanh(final evaluation advantage / 40)',seatSwapped:true,comparison:'transposition-table best-move ordering on vs off'},summary,pairs};
fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/tt-move-order-benchmark.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({configuration:report.configuration,summary},null,2));
