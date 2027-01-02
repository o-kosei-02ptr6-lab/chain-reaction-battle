import fs from 'node:fs';
import { runMatch, DEFAULT_WEIGHTS } from './autotune.mjs';

const seeds=Array.from({length:60},(_,i)=>101+i*53);
const rows={enabled:{score:0,games:0,wins:0,losses:0,draws:0,moves:0,nodes:0,qNodes:0,elapsedMs:0},disabled:{score:0,games:0,wins:0,losses:0,draws:0,moves:0,nodes:0,qNodes:0,elapsedMs:0}};
const pairs=[];
const recordedGames=[];
for(const seed of seeds){
  for(const swap of [false,true]){
    const enabledOptions={depth:3,nodeLimit:1800,quiescenceEnabled:true};
    const disabledOptions={depth:3,nodeLimit:1800,quiescenceEnabled:false};
    const r=runMatch({weightsA:DEFAULT_WEIGHTS,weightsB:DEFAULT_WEIGHTS,seed,maxPly:120,
      searchOptionsA:swap?disabledOptions:enabledOptions,
      searchOptionsB:swap?enabledOptions:disabledOptions,recordMoves:seed===seeds[0]});
    const enabledPlayer=swap?1:0,disabledPlayer=1-enabledPlayer;
    const scores={enabled:enabledPlayer===0?r.scoreA:r.scoreB,disabled:disabledPlayer===0?r.scoreA:r.scoreB};
    for(const name of ['enabled','disabled']){
      const score=scores[name],metric=r.metrics[name==='enabled'?enabledPlayer:disabledPlayer],row=rows[name];
      row.games++;row.score+=score;row.wins+=score===1?1:0;row.losses+=score===0?1:0;row.draws+=score===.5?1:0;
      row.moves+=metric.moves;row.nodes+=metric.nodes;row.qNodes+=metric.quiescenceNodes;row.elapsedMs+=metric.elapsedMs;
    }
    pairs.push({seed,swap,enabled:scores.enabled,disabled:scores.disabled,plies:r.plies,draw:r.draw});
    if(r.moves)recordedGames.push({seed,swap,roles:{player0:swap?'quiescence-off':'quiescence-on',player1:swap?'quiescence-on':'quiescence-off'},plies:r.plies,draw:r.draw,scoreEnabled:scores.enabled,scoreDisabled:scores.disabled,moves:r.moves});
  }
}
const summary={};
for(const [name,x] of Object.entries(rows))summary[name]={...x,score:x.score/x.games,averageMsPerMove:x.moves?x.elapsedMs/x.moves:0,averageNodesPerMove:x.moves?x.nodes/x.moves:0,averageQuiescenceNodesPerMove:x.moves?x.qNodes/x.moves:0};
const report={generatedAt:new Date().toISOString(),configuration:{pairedSeeds:seeds.length,gamesPerAgent:seeds.length*2,depth:3,nodeLimit:1800,maxPly:120,seatSwapped:true,fullMoveRecording:'first seed only; both seat orders'},summary,pairs,recordedGames};
fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/quiescence-ablation.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({configuration:report.configuration,summary},null,2));
