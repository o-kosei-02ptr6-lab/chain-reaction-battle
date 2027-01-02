// Paired seat-swapped tournament: production alpha-beta vs experimental MCTS.
import { createGame, livingPlayers } from './engine.mjs';
import { choose, move, DEFAULT_WEIGHTS } from './autotune.mjs';
import { chooseMcts } from './mcts.mjs';

function play(seed,swap,options) {
  let s=createGame({players:2,seed,jobs:['none','none']});
  const metrics={alpha:{moves:0,elapsedMs:0,nodes:0},mcts:{moves:0,elapsedMs:0,iterations:0}};
  while(s.ply<options.maxPly&&!s.gameOver){
    const p=s.turn,kind=(p===0)!==swap?'alpha':'mcts',started=performance.now();
    let index;
    if(kind==='alpha'){
      const stats={};
      index=choose(s,p,options.weights,{depth:options.depth,nodeLimit:options.nodeLimit,stats});
      metrics.alpha.moves++;metrics.alpha.elapsedMs+=performance.now()-started;
      metrics.alpha.nodes+=stats.nodes??0;
    }else{
      const stats={};
      index=chooseMcts(s,p,{iterations:options.iterations,rolloutPlies:options.rolloutPlies,
        seed:(seed+s.ply*2654435761)>>>0,stats});
      metrics.mcts.moves++;metrics.mcts.elapsedMs+=performance.now()-started;
      metrics.mcts.iterations+=stats.iterations??0;
    }
    if(index===undefined)break;
    if(kind==='alpha')s=move(s,index,p,options.weights).state;
    else {
      // MCTS returns a legal board cell; use the exact same production transition.
      const { playMove, legalShotTargets, playSniperShot, retainSniperShot }=awaitlessEngine;
      const result=playMove(s,index);
      s=result.state;
      if(s.pendingShot){
        const targets=legalShotTargets(s,p);
        if(targets.length){
          let best=targets[0],value=-Infinity;
          for(const target of targets){
            const candidate=playSniperShot(s,target);
            const score=candidate.board.reduce((sum,c)=>sum+(c.o===p?1:c.o>=0?-1:0)*(1+c.v*.22),0);
            if(score>value){value=score;best=target;}
          }
          s=playSniperShot(s,best);
        }else s=retainSniperShot(s);
      }
    }
  }
  const alive=livingPlayers(s);
  const alphaPlayer=swap?1:0;
  const score=s.gameOver?(s.winner===alphaPlayer?1:s.winner===null?.5:0):.5;
  return {seed,swap,alphaScore:score,mctsScore:1-score,plies:s.ply,draw:!s.gameOver||s.draw||alive.length!==1,metrics};
}
// Engine functions are statically imported through this binding to avoid divergent rules.
import * as awaitlessEngine from './engine.mjs';

export function compareAgents({
  seeds=[101,211,307,401,503,601],weights=DEFAULT_WEIGHTS,
  depth=4,nodeLimit=1800,iterations=160,rolloutPlies=40,maxPly=180
}={}) {
  const options={weights,depth,nodeLimit,iterations,rolloutPlies,maxPly};
  const games=[];
  for(const seed of seeds){
    games.push(play(seed,false,options));
    games.push(play(seed,true,options));
  }
  const alphaScore=games.reduce((sum,g)=>sum+g.alphaScore,0)/games.length;
  const pairedScores=seeds.map(seed=>games.filter(g=>g.seed===seed).reduce((sum,g)=>sum+g.alphaScore,0)/2);
  const pairedVariance=pairedScores.reduce((sum,x)=>sum+(x-alphaScore)**2,0)/Math.max(1,pairedScores.length-1);
  const standardError=Math.sqrt(pairedVariance/Math.max(1,pairedScores.length));
  const confidence95={lower:Math.max(0,alphaScore-1.96*standardError),upper:Math.min(1,alphaScore+1.96*standardError)};
  const summarize=key=>{
    const rows=games.flatMap(g=>[g.metrics[key]]);
    const moves=rows.reduce((n,x)=>n+x.moves,0);
    const elapsedMs=rows.reduce((n,x)=>n+x.elapsedMs,0);
    return {moves,elapsedMs,averageMsPerMove:moves?elapsedMs/moves:0,
      nodes:rows.reduce((n,x)=>n+(x.nodes??0),0),
      iterations:rows.reduce((n,x)=>n+(x.iterations??0),0)};
  };
  return {games:games.length,pairedSeeds:seeds.length,alphaScore,mctsScore:1-alphaScore,pairedScores,standardError,confidence95,
    alphaWins:games.filter(g=>g.alphaScore===1).length,
    mctsWins:games.filter(g=>g.mctsScore===1).length,
    draws:games.filter(g=>g.draw).length,
    alphaFirstScore:games.filter(g=>!g.swap).reduce((n,g)=>n+g.alphaScore,0)/seeds.length,
    alphaSecondScore:games.filter(g=>g.swap).reduce((n,g)=>n+g.alphaScore,0)/seeds.length,
    alphaMetrics:summarize('alpha'),mctsMetrics:summarize('mcts'),gamesDetail:games};
}

if (process.argv[1]?.endsWith('compare.mjs')) {
  const report=compareAgents({seeds:[13,29,43,71,101,131,173,211,257,307,359,401,449,503,557,601,653,701,751,809],iterations:240,rolloutPlies:24,maxPly:120});
  process.stdout.write(JSON.stringify(report,null,2));
}
