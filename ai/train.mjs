import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tune, runMatch } from './autotune.mjs';

const weightsPath='ai/weights.json';
const checkpointPath='.training-checkpoint.json';
const previous=JSON.parse(fs.readFileSync(weightsPath,'utf8'));
const baseline={...previous.weights};
const started=Date.now();
const trainingSeed=randomBytes(4).readUInt32LE(0)||1;
const trainingRounds=22,seedsPerRound=8,validationGamesPerSeat=200;
const checkpointExists=fs.existsSync(checkpointPath);
let checkpoint=checkpointExists?JSON.parse(fs.readFileSync(checkpointPath,'utf8')):null;
if(checkpoint && (checkpoint.version!==1 || checkpoint.trainingSeed==null)) throw new Error('Incompatible training checkpoint; refusing to overwrite it.');

function persistCheckpoint(data){
  fs.writeFileSync(checkpointPath,JSON.stringify(data,null,2)+'\n');
  execFileSync('git',['add',checkpointPath],{stdio:'inherit'});
  try { execFileSync('git',['diff','--cached','--quiet']); }
  catch {
    execFileSync('git',['-c','user.name=github-actions[bot]','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com','commit','-m',`Checkpoint AI training: ${data.phase} ${data.completedRounds??data.completedValidationSeeds??0}`],{stdio:'inherit'});
    execFileSync('git',['push','-o','notification=false','origin','HEAD:setup/rule-audit-and-ai'],{stdio:'inherit'});
  }
}
function removeCheckpoint(){
  if(!fs.existsSync(checkpointPath)) return;
  fs.rmSync(checkpointPath);
  execFileSync('git',['add','-A',checkpointPath],{stdio:'inherit'});
  execFileSync('git',['-c','user.name=github-actions[bot]','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com','commit','-m','Complete AI training checkpoint'],{stdio:'inherit'});
  execFileSync('git',['push','-o','notification=false','origin','HEAD:setup/rule-audit-and-ai'],{stdio:'inherit'});
}
const seed=checkpoint?.trainingSeed??trainingSeed;
let tuned;
if(checkpoint?.phase==='validation'){
  tuned=checkpoint.tuned;
}else{
  tuned=tune({
    rounds:trainingRounds,seedsPerRound,seed,initialWeights:baseline,
    resume:checkpoint?.phase==='tuning'?checkpoint:null,
    onRound:progress=>persistCheckpoint({version:1,phase:'tuning',trainingSeed:seed,...progress})
  });
  checkpoint={version:1,phase:'validation',trainingSeed:seed,tuned,
    validationSeeds:[],completedValidationSeeds:0,score:0,wins:0,losses:0,draws:0,
    firstScore:0,secondScore:0,totalPlies:0,decisive:0,outcomes:[],pairedScores:[]};
  const old=checkpointExists?JSON.parse(fs.readFileSync(checkpointPath,'utf8')):null;
  if(old?.phase==='validation') checkpoint=old;
  else persistCheckpoint(checkpoint);
}
const seedSet=new Set(checkpoint.validationSeeds??[]);
if(seedSet.size===0){while(seedSet.size<validationGamesPerSeat)seedSet.add(randomBytes(4).readUInt32LE(0)||1);checkpoint.validationSeeds=[...seedSet];persistCheckpoint(checkpoint);}
const validationSeeds=checkpoint.validationSeeds;
let {score=0,wins=0,losses=0,draws=0,firstScore=0,secondScore=0,totalPlies=0,decisive=0,outcomes=[],pairedScores=[]}=checkpoint;
for(let si=checkpoint.completedValidationSeeds??0;si<validationSeeds.length;si++){
  const seedValue=validationSeeds[si],seedScores=[];
  for(const swap of [false,true]){
    const r=runMatch({weightsA:swap?baseline:tuned.weights,weightsB:swap?tuned.weights:baseline,seed:seedValue,jobs:['none','none'],maxPly:180,searchOptions:{depth:4,nodeLimit:1800}});
    const candidateScore=swap?r.scoreB:r.scoreA;
    score+=candidateScore;totalPlies+=r.plies;decisive+=Number(!r.draw);
    if(swap)secondScore+=candidateScore;else firstScore+=candidateScore;
    outcomes.push(candidateScore);seedScores.push(candidateScore);
    if(candidateScore===1)wins++;else if(candidateScore===0)losses++;else draws++;
  }
  pairedScores.push((seedScores[0]+seedScores[1])/2);
  if((si+1)%10===0 || si+1===validationSeeds.length){
    persistCheckpoint({version:1,phase:'validation',trainingSeed:seed,tuned,validationSeeds,completedValidationSeeds:si+1,score,wins,losses,draws,firstScore,secondScore,totalPlies,decisive,outcomes,pairedScores});
  }
}
const validationGames=outcomes.length,validationScore=score/validationGames;
const pairedVariance=pairedScores.reduce((sum,x)=>sum+(x-validationScore)**2,0)/(pairedScores.length-1);
const standardError=Math.sqrt(pairedVariance/pairedScores.length);
const confidence95={lower:Math.max(0,validationScore-1.96*standardError),upper:Math.min(1,validationScore+1.96*standardError)};
const seatScores={first:firstScore/validationSeeds.length,second:secondScore/validationSeeds.length};
const baselineSeatScores={first:1-seatScores.second,second:1-seatScores.first};
const adopted=tuned.accepted>0&&validationScore>=.55&&confidence95.lower>.50&&seatScores.first>=.50&&seatScores.second>=.50;
const finalWeights=adopted?tuned.weights:baseline;
const trainingGames=tuned.history.reduce((n,h)=>n+h.games,0);
const report={generatedAt:new Date().toISOString(),configuration:{rounds:trainingRounds,seedsPerRound,trainingSeed,trainingMaxPly:180,trainingNodeLimit:1800,trainingGames,validationGames,validationSeeds:validationSeeds.length,validationSeedsList:validationSeeds,maxPly:180,nodeLimit:1800,seatSwapped:true,validationMethod:'fresh paired seeds; candidate and baseline swap seats; 95% CI calculated from per-seed paired mean scores; score 1/0.5/0',pairedConfidenceIntervals:true},previousWeights:baseline,proposedWeights:tuned.weights,acceptedRounds:tuned.accepted,attemptedRounds:tuned.attempted,validation:{games:validationGames,score:validationScore,wins,losses,draws,seatScores,baselineSeatScores,averagePlies:totalPlies/validationGames,decisiveGames:decisive,drawRate:draws/validationGames,standardError,confidence95,adoptionThreshold:.55,requiredLowerBound:.50},adopted,finalWeights,history:tuned.history,elapsedMs:Date.now()-started};
fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/training-report.json',JSON.stringify(report,null,2));
if(adopted){const updated={...previous,weights:finalWeights,accepted:(previous.accepted??0)+tuned.accepted,attempted:(previous.attempted??0)+tuned.attempted,history:[...(previous.history??[]),...tuned.history].slice(-100),lastTraining:{generatedAt:report.generatedAt,validationScore,validationGames,confidence95,seatScores,baselineSeatScores}};fs.writeFileSync(weightsPath,JSON.stringify(updated,null,2)+'\n');}
removeCheckpoint();
console.log(JSON.stringify({trainingGames,acceptedRounds:tuned.accepted,validation:report.validation,adopted,elapsedMs:report.elapsedMs},null,2));
