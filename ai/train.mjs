import fs from 'node:fs';
import { DEFAULT_WEIGHTS, tune, runMatch } from './autotune.mjs';

const path='ai/weights.json';
const previous=JSON.parse(fs.readFileSync(path,'utf8'));
const baseline={...previous.weights};
const started=Date.now();
const tuned=tune({
  rounds:6,
  seedsPerRound:8,
  seed:20261223,
  initialWeights:baseline,
  jobs:['none','none']
});

// Independent, seat-swapped holdout. Only persist a candidate that clears this gate.
const validationSeeds=Array.from({length:50},(_,i)=>900001+i*101);
let score=0,wins=0,losses=0,draws=0;
for(const seed of validationSeeds)for(const swap of [false,true]){
  const r=runMatch({
    weightsA:swap?baseline:tuned.weights,
    weightsB:swap?tuned.weights:baseline,
    seed,
    jobs:['none','none'],
    maxPly:180,
    searchOptions:{depth:2,nodeLimit:1800}
  });
  const candidateScore=swap?r.scoreB:r.scoreA;
  score+=candidateScore;
  if(candidateScore===1)wins++;else if(candidateScore===0)losses++;else draws++;
}
const validationScore=score/(validationSeeds.length*2);
const adopted=tuned.accepted>0&&validationScore>=0.55;
const finalWeights=adopted?tuned.weights:baseline;
const report={
  generatedAt:new Date().toISOString(),
  configuration:{rounds:6,seedsPerRound:8,trainingGames:tuned.history.reduce((n,h)=>n+h.games,0),validationGames:100,maxPly:180,nodeLimit:1800,seatSwapped:true},
  previousWeights:baseline,
  proposedWeights:tuned.weights,
  acceptedRounds:tuned.accepted,
  attemptedRounds:tuned.attempted,
  validation:{games:100,score:validationScore,wins,losses,draws,adoptionThreshold:0.55},
  adopted,
  finalWeights,
  history:tuned.history,
  elapsedMs:Date.now()-started
};
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/training-report.json',JSON.stringify(report,null,2));
if(adopted){
  const updated={...previous,weights:finalWeights,accepted:(previous.accepted??0)+tuned.accepted,attempted:(previous.attempted??0)+tuned.attempted,history:[...(previous.history??[]),...tuned.history].slice(-100),lastTraining:{generatedAt:report.generatedAt,validationScore,validationGames:100}};
  fs.writeFileSync(path,JSON.stringify(updated,null,2)+'\\n');
}
console.log(JSON.stringify({acceptedRounds:tuned.accepted,validation:report.validation,adopted,elapsedMs:report.elapsedMs},null,2));
