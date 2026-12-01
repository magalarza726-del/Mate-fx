import {createInterface} from 'node:readline';
import {chooseF11} from '../assets/lmm/chess/f11-match.mjs';
const rl=createInterface({input:process.stdin,crlfDelay:Infinity});
for await(const line of rl){try{const p=JSON.parse(line);process.stdout.write(JSON.stringify({ok:true,...chooseF11(p)})+'\n')}catch(e){process.stdout.write(JSON.stringify({ok:false,error:e.message})+'\n')}}
