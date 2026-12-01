import {createInterface} from 'node:readline';
import {requestMental} from '../assets/lmm/chess/mental-selective.mjs';
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){try{process.stdout.write(JSON.stringify({ok:true,...requestMental(JSON.parse(line))})+'\n')}catch(e){process.stdout.write(JSON.stringify({ok:false,error:e.message})+'\n')}}
