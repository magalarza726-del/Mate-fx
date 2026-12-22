#!/usr/bin/env python3
"""Depth ladder: normal Fruit UCI search, plus strictly bounded selective mental search."""
import argparse, hashlib, math, pathlib, random, re, statistics
from collections import Counter
from contextlib import ExitStack
import chess
from engine import Fruit
from evaluate import ROOT, read, write, verify_game
from build import digest
from stage10 import MODELS, HASHES, SF_SHA, rank_value, metrics_for

DEPTHS=tuple(range(1,7)); SHARDS=6; SEED=28432; WIDTH_ROOT=5; WIDTH_INNER=2; MATE=100000
STAGE10_RUN='51059588951'
MATERIAL={chess.PAWN:100,chess.KNIGHT:325,chess.BISHOP:325,chess.ROOK:500,chess.QUEEN:1000}
def avg(v):return statistics.mean(v) if v else None
def hashed(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def terminal_value(b,side,ply):
    t=b.outcome(claim_draw=False)
    if t is None:return None
    if t.winner is None:return 0
    return MATE-ply if t.winner==side else -MATE+ply

def numeric(v):return None if abs(v)>=MATE-200 else v

def check_reference(a):
    raw=read(a.reference); report=read(a.root.parent/'fruit-lab-data/stage10/assessment.json')
    cfg=report['config'];assert cfg['runId']==STAGE10_RUN and cfg['models']==HASHES and cfg['stockfishSha256']==SF_SHA
    assert cfg['corpusManifestSha256']==digest(a.root/'manifest.json') and cfg['planSha256']==digest(a.reference_plan) and raw['plan']==read(a.reference_plan)
    rows=raw['rows']; assert len(rows)==168 and len({r['spec']['id'] for r in rows})==168 and all(r['referenceValid'] for r in rows)
    for r in rows:
        assert r['config']['runId']==STAGE10_RUN and r['config']['planSha256']==cfg['planSha256'] and r['config']['models']==HASHES
        assert r['spec'] in raw['plan']['rows']
        b=chess.Board(r['spec']['fen']);assert set(r['moves'])=={m.uci() for m in b.legal_moves}
        assert all(m['reference'] and not m['reference']['bound'] for m in r['moves'].values())
    return raw,report

def make_plan(a):
    raw,report=check_reference(a);strict=[]
    for split in ('validation','test'):
        for ph in ('opening','middle','end'):
            for side in ('white','black'):
                rs=[r for r in raw['rows'] if all(r['spec'][k]==v for k,v in [('split',split),('phase',ph),('side',side)])]
                strict.extend(r['spec']['id'] for r in sorted(rs,key=lambda r:hashed(r['spec']['id']))[:4])
    assert len(set(strict))==48
    write(a.plan,{'schema':'fruitfx-stage11-plan-v1','referenceRawSha256':digest(a.reference),'referencePlanSha256':digest(a.reference_plan),'corpusManifestSha256':digest(a.root/'manifest.json'),'depths':list(DEPTHS),'widths':[WIDTH_ROOT,WIDTH_INNER],'seed':SEED,'strictIds':sorted(strict),'ids':{s:[r['spec']['id'] for r in raw['rows'] if r['spec']['split']==s] for s in ('validation','test')}})
    print('PLAN',len(raw['rows']),len(strict),flush=True)

def uci_search(e,b,depth):
    e.position(b);e.send(f'go depth {depth}');lines=e.until('bestmove '); move=lines[-1].split()[1]
    assert chess.Move.from_uci(move) in b.legal_moves,(e.name,depth,move,b.fen())
    scores=[];nodes=ms=None
    for line in lines:
        if not line.startswith('info '):continue
        n=re.search(r'\bnodes (\d+)',line);t=re.search(r'\btime (\d+)',line)
        if n:nodes=int(n[1])
        if t:ms=int(t[1])
        m=re.search(r'\bdepth (\d+).*?\bscore (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?',line)
        if m:
            pv=line.split(' pv ',1)[1].split() if ' pv ' in line else []
            if pv and pv[0]==move:scores.append((int(m[1]),m[2],int(m[3]),m[4],pv))
    assert scores and nodes is not None,(e.name,depth,lines[-10:])
    d,kind,v,bound,pv=scores[-1]; assert d<=depth,(e.name,d,depth)
    return {'move':move,'cp':v if kind=='cp' else None,'mate':v if kind=='mate' else None,'bound':bound,'depth':d,'nodes':nodes,'ms':ms,'pvLength':len(pv),'pv':pv}

class Beam:
    """No Fruit search. Full legal successor scoring at each expanded node; selective expansion."""
    def __init__(self,e,b):
        self.e=e;self.side=b.turn;self.count=Counter()
    def value(self,b,ply):
        self.count['scored']+=1;self.count['maxPly']=max(self.count['maxPly'],ply)
        assert ply<=6
        t=terminal_value(b,self.side,ply)
        if t is not None:self.count['terminal']+=1;return t,True
        # Fruit's static command rejects checked boards. Explicit common fallback, no extra ply.
        if b.is_check():
            self.count['checkMaterialFallback']+=1
            return sum(w*(len(b.pieces(t,self.side))-len(b.pieces(t,not self.side))) for t,w in MATERIAL.items()),False
        x=self.e.static(b);assert x['cp'] is not None;self.count['staticCalls']+=1
        return x['cp']*(1 if self.side else -1),False
    def visit(self,b,remaining,ply=0):
        assert remaining+ply==6
        self.count['expanded']+=1
        maximizing=b.turn==self.side; order=lambda mv:(-mv[1] if maximizing else mv[1],mv[0])
        children=[]
        for m in sorted(b.legal_moves,key=lambda m:m.uci()):
            b.push(m);v,terminal=self.value(b,ply+1);b.pop();children.append((m.uci(),v,terminal))
        assert children
        children.sort(key=order);best=children[:WIDTH_ROOT if ply==0 else WIDTH_INNER]
        # First horizon includes all legal candidates; at longer horizons only beam candidates expand.
        ladder={1:{'value':children[0][1],'ranking':[x[0] for x in children]}}
        if remaining>1:
            results={}
            for u,v,t in best:
                if t:results[u]={h:{'value':v} for h in range(1,remaining)}
                else:
                    b.push_uci(u);results[u]=self.visit(b,remaining-1,ply+1);b.pop()
            for h in range(2,remaining+1):
                seq=sorted(((u,res[h-1]['value']) for u,res in results.items()),key=order)
                ladder[h]={'value':seq[0][1],'ranking':[u for u,v in seq]}
        return ladder
    def search(self,b):
        r=self.visit(b,6)
        return {str(h):{'move':x['ranking'][0],'top3':x['ranking'][:3],'cp':numeric(x['value']),'mateValue':None if numeric(x['value']) is not None else x['value']} for h,x in r.items()},dict(self.count)

def run(a):
    raw,report=check_reference(a);p=read(a.plan);assert p['referenceRawSha256']==digest(a.reference) and p['depths']==list(DEPTHS)
    cfg={'runId':a.run_id,'planSha256':digest(a.plan),'referenceRunId':STAGE10_RUN,'referenceRawSha256':digest(a.reference),'models':HASHES,'split':a.split,'smoke':a.smoke}
    manifest=read(a.root/'manifest.json');entries={g['id']:g for g in manifest['games']};models=read(a.builds/'stage9-builds.json')['models'];rows={r['spec']['id']:r for r in raw['rows']}
    jobs=p['ids'][a.split][a.shard::SHARDS]
    if a.smoke:jobs=[next(g for g in jobs if g in p['strictIds'])] if any(g in p['strictIds'] for g in jobs) else jobs[:1]
    with ExitStack() as stack:
        engines={}
        for k,h in HASHES.items():
            f=a.builds/models[k]['binary'];assert digest(f)==h==models[k]['sha256'];f.chmod(0o755);engines[k]=stack.enter_context(Fruit(f,timeout=60))
        for gid in jobs:
            ref=rows[gid];spec=ref['spec'];path=a.out/(gid+'.json');src=a.root/'games'/(gid+'.json');assert digest(src)==spec['sha256']
            if path.exists():
                old=read(path);assert old['config']==cfg and old['spec']==spec;continue
            b=next(b for b,r in verify_game(entries[gid],read(src),manifest) if r['ply']==spec['ply']);assert b.fen(en_passant='legal')==spec['fen']
            native={};strict={};counts={}
            for k,e in engines.items():
                native[k]={str(h):uci_search(e,b,h) for h in DEPTHS}
                if gid in p['strictIds'] or a.smoke:strict[k],counts[k]=Beam(e,b).search(b)
            write(path,{'config':cfg,'spec':spec,'native':native,'strict':strict,'strictCounts':counts});print('POSITION',a.split,a.shard,gid,'strict' if strict else 'native',flush=True)

def loss_result(ref,res):
    vs={u:m['reference'] for u,m in ref['moves'].items()};best=max(rank_value(v) for v in vs.values());selected=vs[res['move']];best_s=next(v for v in vs.values() if rank_value(v)==best);score=rank_value(selected)
    return {'top1':int(score==best),'top3':int(any(rank_value(vs[u])==best for u in res['top3'])) if 'top3' in res else None,'lossCp':best_s['cp']-selected['cp'] if best_s['cp'] is not None and selected['cp'] is not None else None,'missWinningMate':int(best_s['mate'] is not None and best_s['mate']>0 and not(selected['mate'] is not None and selected['mate']>0)),'rootMAECp':abs(best_s['cp']-res['cp']) if best_s['cp'] is not None and res.get('cp') is not None and res.get('bound') is None else None,'rootBiasCp':res['cp']-best_s['cp'] if best_s['cp'] is not None and res.get('cp') is not None and res.get('bound') is None else None,'nodes':res.get('nodes'),'pvLength':res.get('pvLength')}

def ladder(rows,refs,mode,k):
    out={}
    for h in DEPTHS:
        items=[loss_result(refs[r['spec']['id']],r[mode][k][str(h)]) for r in rows]
        m={'n':len(items)}
        for f in ('top1','top3','lossCp','missWinningMate','rootMAECp','rootBiasCp','nodes','pvLength'):
            v=[x[f] for x in items if x[f] is not None];m[f]=avg(v);m[f+'N']=len(v)
        l=[x['lossCp'] for x in items if x['lossCp'] is not None];m['medianLossCp']=statistics.median(l) if l else None;m['lossOver100']=avg([int(x>100) for x in l]);m['lossOver200']=avg([int(x>200) for x in l]);out[str(h)]=m
    return out

def baseline(rows,refs,k):
    ms=[metrics_for(refs[r['spec']['id']],k) for r in rows];out={'n':len(ms)}
    for f in ('top1','top3','lossCp','spearman'):
        v=[m[f] for m in ms if m[f] is not None];out[f]=avg(v);out[f+'N']=len(v)
    return out

def pair_ci(rows,refs,mode,k,h):
    vals=[]
    for r in rows:
        ref=refs[r['spec']['id']];x=loss_result(ref,r[mode][k][str(h)])['lossCp'];y=loss_result(ref,r[mode]['fx3'][str(h)])['lossCp']
        if x is not None and y is not None:vals.append(x-y)
    if not vals:return {'n':0,'mean':None,'ci95':None}
    rng=random.Random(SEED);boot=sorted(statistics.mean(rng.choices(vals,k=len(vals))) for _ in range(3000));return {'n':len(vals),'mean':avg(vals),'ci95':[boot[75],boot[2924]]}

def merge(a):
    raw,assess=check_reference(a);p=read(a.plan);assert p['referenceRawSha256']==digest(a.reference)
    refs={r['spec']['id']:r for r in raw['rows']};rows=[]
    for gid,ref in refs.items():
        r=read(a.out/(gid+'.json'));assert r['spec']==ref['spec'] and r['config']['planSha256']==digest(a.plan) and r['config']['referenceRawSha256']==digest(a.reference) and r['config']['models']==HASHES and r['config']['runId']==a.run_id and not r['config']['smoke']
        assert set(r['native'])==set(MODELS) and bool(r['strict'])==(gid in p['strictIds'])
        for mode in ('native','strict'):
            for k,ds in r[mode].items():
                assert set(ds)==set(map(str,DEPTHS)) and all(v['move'] in ref['moves'] for v in ds.values())
                if mode=='strict':assert r['strictCounts'][k]['maxPly']<=6 and set(r['strict'])==set(MODELS) and all(set(v['top3'])<=set(ref['moves']) for v in ds.values())
        rows.append(r)
    assert len(rows)==168 and sum(bool(r['strict']) for r in rows)==48
    out={'schema':'fruitfx-stage11-assessment-v1','config':{'corpusManifestSha256':p['corpusManifestSha256'],'planSha256':digest(a.plan),'referenceRawSha256':digest(a.reference),'referenceRunId':STAGE10_RUN,'runId':a.run_id,'depths':list(DEPTHS),'strictWidths':[WIDTH_ROOT,WIDTH_INNER],'models':HASHES},'warning':'Profundidad UCI nominal: puede visitar más semijugadas por extensiones y quiescencia. El brazo estricto tiene horizonte máximo 6, búsqueda selectiva 5/2 y material clásico común si sucesora en jaque no terminal (Fruit no ofrece estática en jaque); no es minimax exhaustivo ni prueba humana. Referencia Stockfish MultiPV de fase 10, profundidades 11/12; mates separados, IC pareados exploratorios.','splits':{}}
    for split in ('validation','test'):
        rs=[r for r in rows if r['spec']['split']==split]; st=[r for r in rs if r['strict']]
        out['splits'][split]={'nativePositions':len(rs),'strictPositions':len(st),'baseline':{k:baseline(rs,refs,k) for k in MODELS},'strictBaseline':{k:baseline(st,refs,k) for k in MODELS},'native':{k:ladder(rs,refs,'native',k) for k in MODELS},'strict':{k:ladder(st,refs,'strict',k) for k in MODELS},'nativeOnStrict':{k:ladder(st,refs,'native',k) for k in MODELS},'strictCounts':{k:{f:sum(r['strictCounts'][k].get(f,0) for r in st) for f in ('scored','staticCalls','checkMaterialFallback','terminal','expanded')}|{'maxPly':max(r['strictCounts'][k]['maxPly'] for r in st)} for k in MODELS},'pairedDepth6VsFX3':{mode:{k:pair_ci(dataset,refs,mode,k,6) for k in MODELS if k!='fx3'} for mode,dataset in [('native',rs),('strict',st)]},'byPhase':{ph:{mode:{k:ladder([r for r in dataset if r['spec']['phase']==ph],refs,mode,k) for k in MODELS} for mode,dataset in [('native',rs),('strict',st)]} for ph in ('opening','middle','end')}}
    write(a.publish,out);write(a.out/'raw.json',{'plan':p,'rows':rows});print('SUMMARY',[(s,[(k,x['native'][k]['6']['lossCp'],x['strict'][k]['6']['lossCp']) for k in MODELS]) for s,x in out['splits'].items()],flush=True)

def selftest():
    class Fake:
        def static(self,b):return {'cp':0}
    b=chess.Board('8/8/8/8/8/7k/R7/K7 w - - 0 1');v,c=Beam(Fake(),b).search(b);assert set(v)==set(map(str,DEPTHS)) and c['maxPly']<=6 and b.fen()=='8/8/8/8/8/7k/R7/K7 w - - 0 1';assert all(x['move'] in {m.uci() for m in b.legal_moves} for x in v.values())
    print('SELFTEST OK',c,flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['plan','evaluate','merge','selftest']);p.add_argument('--root',type=pathlib.Path,default=ROOT);p.add_argument('--reference',type=pathlib.Path,default=pathlib.Path('work/reference.json'));p.add_argument('--reference-plan',type=pathlib.Path,default=pathlib.Path('work/reference-plan.json'));p.add_argument('--plan',type=pathlib.Path,default=pathlib.Path('work/depth-plan.json'));p.add_argument('--builds',type=pathlib.Path,default=pathlib.Path('work/stage9-build'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/depth-results'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage11/assessment.json'));p.add_argument('--split',choices=['validation','test'],default='validation');p.add_argument('--shard',type=int,choices=range(SHARDS),default=0);p.add_argument('--run-id',default='local');p.add_argument('--smoke',action='store_true');a=p.parse_args();{'plan':lambda:make_plan(a),'evaluate':lambda:run(a),'merge':lambda:merge(a),'selftest':selftest}[a.mode]()
