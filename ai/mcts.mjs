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
  for(const c of s.board)if(c.o>=0)score+=(c.o===p?1:-1)*(1+c.v*.22);
  return score;
}
function apply(s,index,p) {
  const result=playMove(s,index);
  return resolveShot(result.state,p);
}
function rollout(s,root,random,maxPlies) {
  let state=s;
  for(let k=0;k<maxPlies&&!state.gameOver;k++){
    const p=state.turn,moves=legalMoves(state,p);
    if(!moves.length)break;
    // Mild tactical bias, while retaining stochastic exploration.
    let selected=moves[Math.floor(random()*moves.length)],best=-Infinity;
    for(const i of moves){
      const cell=state.board[i];
      const tactical=(cell.v===3?2.2:cell.v===2?.8:0)+random()*.9;
      if(tactical>best){best=tactical;selected=i;}
    }
    state=apply(state,selected,p);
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
  const root={state:clone(state),player:player,visits:0,value:0,children:[],untried:[...moves]};
  const budget=Math.max(moves.length,Math.floor(iterations));
  for(let n=0;n<budget;n++){
    let node=root;
    // Selection
    while(!node.untried.length&&node.children.length&&!node.state.gameOver){
      node=node.children.reduce((a,b)=>{
        const sign=node.player===player?1:-1;
        const ua=sign*b.value/(b.visits||1)+exploration*Math.sqrt(Math.log(node.visits+1)/(b.visits||1));
        const ub=sign*a.value/(a.visits||1)+exploration*Math.sqrt(Math.log(node.visits+1)/(a.visits||1));
        return ua>ub?b:a;
      });
    }
    // Expansion
    if(node.untried.length&&!node.state.gameOver){
      const at=Math.floor(random()*node.untried.length),moveIndex=node.untried.splice(at,1)[0];
      const next=apply(node.state,moveIndex,node.player);
      const child={state:next,player:next.turn,move:moveIndex,visits:0,value:0,children:[],
        untried:next.gameOver?[]:legalMoves(next,next.turn),parent:node};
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
