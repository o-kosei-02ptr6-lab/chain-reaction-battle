// Experimental Monte Carlo Tree Search agent for two-player games.
// It uses the shared rule engine; the production alpha-beta agent is untouched.
import {
  playMove, legalShotTargets, playSniperShot, retainSniperShot,
  livingPlayers
} from './engine.mjs';

const clone = s => ({...s, board:s.board.map(c=>({...c})), jobs:[...s.jobs],
  ammo:[...s.ammo], centres:[...s.centres],
  pendingShot:s.pendingShot?{...s.pendingShot}:null});
const rngFor = seed => {
  let x=(seed>>>0)||0x9e3779b9;
  return () => { x^=x<<13; x^=x>>>17; x^=x<<5; return (x>>>0)/4294967296; };
};
const legalMoves = (s,p) => s.board.map((c,i)=>c.o===p?i:-1).filter(i=>i>=0);
function resolveShot(s,p) {
  if(!s.pendingShot)return s;
  const targets=legalShotTargets(s,p);
  if(!targets.length)return retainSniperShot(s);
  // Greedy tactical resolution keeps the MCTS action model identical to the UI rules.
  let best=targets[0],bestValue=-Infinity;
  for(const i of targets){
    const next=playSniperShot(s,i);
    const value=quickScore(next,p);
    if(value>bestValue){bestValue=value;best=i;}
  }
  return playSniperShot(s,best);
}
function quickScore(s,p) {
  if(s.gameOver)return s.winner===p?1e6:s.winner===null?0:-1e6;
  let score=0;
  for(const c of s.board)if(c.o>=0){
    const sign=c.o===p?1:-1;
    score+=sign*(1+c.v*.22+(c.v===3?.45:c.v===2?.16:0));
  }
  return score;
}
function apply(s,index,p) {
  const result=playMove(s,index);
  return resolveShot(result.state,p);
}
function orderedMoves(s,p,root){
  const base=quickScore(s,root);
  return legalMoves(s,p).map(i=>{
    const next=apply(s,i,p);
    const score=quickScore(next,root)-base;
    return {i,score};
  }).sort((a,b)=>p===root?b.score-a.score:a.score-b.score);
}
function rollout(s,root,random,maxPlies) {
  let state=s;
  for(let k=0;k<maxPlies&&!state.gameOver;k++){
    const p=state.turn,moves=legalMoves(state,p);
    if(!moves.length)break;
    // Evaluate actual successor positions, not merely the selected cell's charge.
    const candidates=moves.map(i=>{
      const next=apply(state,i,p);
      return {next,score:quickScore(next,p)};
    });
    let selected;
    if(random()<.18){
      selected=candidates[Math.floor(random()*candidates.length)].next;
    }else{
      const best=Math.max(...candidates.map(x=>x.score));
      const weights=candidates.map(x=>Math.exp(Math.max(-18,Math.min(0,(x.score-best)*.7))));
      const total=weights.reduce((a,b)=>a+b,0);
      let pick=random()*total,index=0;
      while(index<weights.length-1&&pick>weights[index]){pick-=weights[index];index++;}
      selected=candidates[index].next;
    }
    state=selected;
  }
  const alive=livingPlayers(state);
  if(state.gameOver)return state.winner===root?1:state.winner===null?.5:0;
  if(alive.length===1)return alive[0]===root?1:0;
  const material=state.board.reduce((sum,c)=>sum+(c.o===root?1:c.o>=0?-1:0)*(1+c.v*.15),0);
  return .5+.45*Math.tanh(material/8);
}
export function chooseMcts(state,player=state.turn,{
  iterations=160,exploration=Math.SQRT2,rolloutPlies=48,seed=20261224,stats=null
}={}) {
  if(state.gameOver||state.pendingShot) return undefined;
  const started=performance.now(),random=rngFor(seed),moves=legalMoves(state,player);
  if(!moves.length)return undefined;
  const root={state:clone(state),player:player,visits:0,value:0,children:[],untried:orderedMoves(state,player,player).map(x=>x.i)};
  const budget=Math.max(moves.length,Math.floor(iterations));
  for(let n=0;n<budget;n++){
    let node=root;
    // Selection
    while(!node.untried.length&&node.children.length&&!node.state.gameOver){
      node=node.children.reduce((a,b)=>{
        const sign=node.player===player?1:-1;
        const ua=sign*b.value/(b.visits||1)+exploration*Math.sqrt(Math.log(node.visits+1)/(b.visits||1))+sign*.35*(b.prior??0)/(1+b.visits);
        const ub=sign*a.value/(a.visits||1)+exploration*Math.sqrt(Math.log(node.visits+1)/(a.visits||1))+sign*.35*(a.prior??0)/(1+a.visits);
        return ua>ub?b:a;
      });
    }
    // Expansion
    if(node.untried.length&&!node.state.gameOver){
      const at=random()<.8?0:Math.floor(random()*node.untried.length),moveIndex=node.untried.splice(at,1)[0];
      const next=apply(node.state,moveIndex,node.player);
      const child={state:next,player:next.turn,move:moveIndex,visits:0,value:0,
        prior:Math.tanh((quickScore(next,player)-quickScore(node.state,player))/4),children:[],
        untried:next.gameOver?[]:orderedMoves(next,next.turn,player).map(x=>x.i),parent:node};
      node.children.push(child);node=child;
    }
    const result=rollout(node.state,player,random,rolloutPlies);
    // Backpropagate from root player's perspective.
    for(let cur=node;cur;cur=cur.parent){cur.visits++;cur.value+=result;}
  }
  const chosen=root.children.length
    ?root.children.reduce((a,b)=>b.visits>a.visits|| (b.visits===a.visits&&(b.value/(b.visits||1))>(a.value/(a.visits||1)))?b:a).move
    :moves[0];
  if(stats){stats.iterations=budget;stats.rootChildren=root.children.length;
    stats.elapsedMs=performance.now()-started;
    stats.visits=root.children.map(c=>({move:c.move,visits:c.visits,score:c.visits?c.value/c.visits:0}));}
  return chosen;
}
