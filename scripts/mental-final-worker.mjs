import {createInterface} from 'node:readline';
import {runFinal} from '../assets/lmm/chess/mental-final.mjs';
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){try{process.stdout.write(JSON.stringify({ok:true,...runFinal(JSON.parse(line))})+'\n')}catch(e){process.stdout.write(JSON.stringify({ok:false,error:e.message})+'\n')}}
