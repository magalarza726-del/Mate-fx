#!/usr/bin/env python3
"""Frozen phase-12 selection policies on 1,000 new roots; game-cluster inference."""
import argparse, hashlib, pathlib, random, statistics, time
from collections import Counter, defaultdict
from contextlib import ExitStack
import chess, chess.engine
from build import digest
from engine import Fruit
from evaluate import ROOT, read, write, verify_game
from stage10 import key, phase, ref, reference_valid, rank_value, SF_SHA
from stage11 import loss_result
from stage12 import Search, cheap, SHA, POLICIES, LEVELS

SEED=28434; SHARDS=20; N=500; DEPTH=12; SPLITS=('validation','test'); PHASES=('end','middle','opening'); PREVIOUS='51059588951'
def hashed(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def avg(xs):return statistics.mean(xs) if xs else None
def rid(s):return f"{s['id']}-{s['ply']}"
def spec_key(s):return key(s['fen'])
def select(pools, seen, target=N):
    """Round robin strata, minimum per-game usage; relax gap/cap, not exclusions."""
    rows=[]; counts=Counter(); strata=Counter(); plies=defaultdict(list)
    avail={k:sorted(v,key=lambda s:hashed(rid(s))) for k,v in pools.items()}
    strata_order=[(p,c) for p in PHASES for c in ('white','black')]
    def pick(k,cap,gap):
        choices=[s for s in avail.get(k,[]) if spec_key(s) not in seen and counts[s['id']]<cap and all(abs(s['ply']-ply)>=gap for ply in plies[s['id']])]
        if not choices:return False
        r=min(choices,key=lambda s:(counts[s['id']],hashed(rid(s))))
        rows.append(r);seen.add(spec_key(r));counts[r['id']]+=1;strata[k]+=1;plies[r['id']].append(r['ply']);return True
    # First balance strata (83/84 each) as far as possible, then fill any deficit.
    for cap,gap in [(16,4),(20,2),(24,1)]:
        goals={k:target//6+(i<target%6) for i,k in enumerate(strata_order)}
        while len(rows)<target:
            progress=False
            for k in sorted(strata_order,key=lambda k:(strata[k],strata_order.index(k))):
                if len(rows)==target:break
                if strata[k]<goals[k]:progress=pick(k,cap,gap) or progress
            if not progress:break
        if len(rows)==target:break
    while len(rows)<target:
        progress=False
        for k in sorted(strata_order,key=lambda k:(strata[k],strata_order.index(k))):
            if len(rows)==target:break
            progress=pick(k,24,1) or progress
        if not progress:raise ValueError(f'Insufficient valid new positions: {len(rows)}/{target}')
    return rows

def make_plan(a):
    manifest=read(a.root/'manifest.json'); parts_path=a.root.parent/'fruit-lab-data/full/ablation.json';parts=read(parts_path);old=read(a.previous_plan)
    assert parts['corpusManifestSha256']==digest(a.root/'manifest.json')==old['corpusManifestSha256']
    prior_report=read(a.root.parent/'fruit-lab-data/stage10/assessment.json');assert prior_report['config']['runId']==PREVIOUS and prior_report['config']['planSha256']==digest(a.previous_plan)
    groups={k:v['games'] for k,v in parts['parts'].items()};entries={g['id']:g for g in manifest['games']};assert len(set(sum(groups.values(),[])))==len(entries)==1000
    excluded={r['id'] for r in old['rows']};assert len(excluded)==168
    banned={key(r['fen']) for r in old['rows']}
    for gid in groups['train']:banned.update(key(r['fen']) for r in read(a.root/'games'/(gid+'.json'))['positions'])
    seen=set(banned);rows=[];source_games={};pool_counts={}
    for split in SPLITS:
        pools=defaultdict(list);gids=set(groups[split])-excluded;source_games[split]=len(gids)
        for gid in sorted(gids,key=hashed):
            src=a.root/'games'/(gid+'.json');sha=digest(src)
            for b,r in verify_game(entries[gid],read(src),manifest):
                if key(r['fen']) in banned or b.is_game_over(claim_draw=False) or b.legal_moves.count()<2:continue
                p=phase(b);s='white' if b.turn else 'black'
                pools[p,s].append(dict(id=gid,split=split,group=entries[gid]['group'],ply=r['ply'],fen=r['fen'],phase=p,side=s,sha256=sha,check=b.is_check()))
        pool_counts[split]={f'{p}:{c}':len(v) for (p,c),v in pools.items()}
        rows.extend(select(pools,seen))
    assert len(rows)==1000 and len({spec_key(r) for r in rows})==1000 and not {r['id'] for r in rows}&excluded and not {r['id'] for r in rows}&set(groups['train'])
    rows.sort(key=lambda r:hashed('shard:'+rid(r)))
    write(a.plan,dict(schema='fruitfx-stage13-plan-v1',seed=SEED,depth=DEPTH,shards=SHARDS,targetPerSplit=N,corpusManifestSha256=digest(a.root/'manifest.json'),splitSha256=digest(parts_path),previousPlanSha256=digest(a.previous_plan),excludedGames=len(excluded),excludedTrainGames=len(groups['train']),availableGames=source_games,eligiblePoolCounts=pool_counts,rows=rows))
    print('PLAN',len(rows),'available games',source_games,'selected games',len({r['id'] for r in rows}),Counter((r['split'],r['phase'],r['side']) for r in rows),flush=True)

def config(a,p):return dict(runId=a.run_id,planSha256=digest(a.plan),corpusManifestSha256=p['corpusManifestSha256'],singleLocalSha256=SHA,stockfishSha256=SF_SHA,depth=DEPTH,policies=list(POLICIES),levels={str(k):v for k,v in LEVELS.items()},smoke=a.smoke)

def do_evaluate(a):
    p=read(a.plan);manifest=read(a.root/'manifest.json');assert p['corpusManifestSha256']==digest(a.root/'manifest.json') and p['depth']==DEPTH and len(p['rows'])==1000
    file=a.builds/'single_local/src/fruit';assert digest(file)==SHA;file.chmod(0o755)
    for ext,h in SF_SHA.items():assert digest(a.sf.with_suffix('.'+ext))==h
    entries={g['id']:g for g in manifest['games']};cfg=config(a,p)
    specs=[r for r in p['rows'] if r['split']==a.split][a.shard::SHARDS];specs=specs[:1] if a.smoke else specs
    with ExitStack() as stack:
        e=stack.enter_context(Fruit(file,timeout=60));sf=stack.enter_context(chess.engine.SimpleEngine.popen_uci(['node',str(a.sf.resolve())],timeout=240))
        sf.configure({k:v for k,v in [('Hash',64),('Threads',1),('Skill Level',20),('UCI_LimitStrength',False)] if k in sf.options});assert 'Stockfish 18 Lite' in sf.id['name']
        for spec in specs:
            path=a.out/(rid(spec)+'.json');src=a.root/'games'/(spec['id']+'.json');assert digest(src)==spec['sha256']
            if path.exists():prev=read(path);assert prev['config']==cfg and prev['spec']==spec;continue
            b=next(b for b,r in verify_game(entries[spec['id']],read(src),manifest) if r['ply']==spec['ply']);assert b.fen(en_passant='legal')==spec['fen']
            legal=sorted(m.uci() for m in b.legal_moves);reference=ref(sf,b,DEPTH);valid=reference_valid(reference,legal,DEPTH)
            if not valid:reference=ref(sf,b,DEPTH);valid=reference_valid(reference,legal,DEPTH)
            # Record reference failures, do not hide their denominator or tune the depth.
            if a.smoke:assert valid,('smoke invalid Stockfish reference',rid(spec))
            root_order=[]
            for m in sorted(b.legal_moves,key=lambda m:m.uci()):
                child=b.copy(stack=True);child.push(m);q,f=cheap(b,child,m)
                if child.is_checkmate():q=100000
                root_order.append((m.uci(),q))
            root_order=sorted(root_order,key=lambda x:(-x[1],x[0]));screen=[u for u,q in root_order[:10]]
            best=max((rank_value(reference[u]) for u in legal),default=None) if valid else None
            retention=int(any(rank_value(reference[u])==best for u in screen)) if valid else None
            policies={};counts={};seconds={};order=sorted(POLICIES,key=lambda k:hashed(rid(spec)+':'+k))
            for k in order:
                t=time.perf_counter();policies[k],counts[k]=Search(e,b,k).run(b);seconds[k]=time.perf_counter()-t
            assert all(counts[k]['maxPly']<=6 and all(x['move'] in legal for x in policies[k].values()) for k in POLICIES)
            write(path,dict(config=cfg,spec=spec,referenceValid=valid,reference=reference,legal=legal,rootScreen=screen,rootBestRetained=retention,policies=policies,counts=counts,seconds=seconds,policyOrder=order))
            print('POSITION',a.split,a.shard,rid(spec),valid,{k:round(seconds[k],2) for k in POLICIES},flush=True)

def cluster_ci(pairs,tag):
    groups=defaultdict(list)
    for gid,v in pairs:groups[gid].append(v)
    g=[(sum(v),len(v)) for gid,v in sorted(groups.items())];rng=random.Random(hashed(tag))
    if not g:return dict(n=0,games=0,mean=None,ci95=None)
    bs=[]
    for i in range(3000):
        draw=rng.choices(g,k=len(g));bs.append(sum(x for x,n in draw)/sum(n for x,n in draw))
    bs.sort();return dict(n=len(pairs),games=len(g),mean=avg([v for gid,v in pairs]),ci95=[bs[75],bs[2924]])

def summary(rows,tag,ci=True):
    good=[r for r in rows if r['referenceValid']];rout={'positions':len(rows),'games':len({r['spec']['id'] for r in rows}),'validReference':len(good),'referenceFailures':len(rows)-len(good),'rootBestRetained':avg([r['rootBestRetained'] for r in good]),'rootBestRetainedN':len(good),'phaseCounts':dict(Counter(r['spec']['phase'] for r in rows)),'sideCounts':dict(Counter(r['spec']['side'] for r in rows)),'rootCheckCount':sum(r['spec']['check'] for r in rows),'maxPositionsPerGame':max(Counter(r['spec']['id'] for r in rows).values(),default=0),'policies':{}}
    def get(r,k,h):return loss_result({'moves':{u:{'reference':s} for u,s in r['reference'].items()}},r['policies'][k][str(h)])
    for k in POLICIES:
        counts=Counter()
        for r in rows:counts.update({f:n for f,n in r['counts'][k].items() if f!='maxPly'})
        lev={}
        for h in LEVELS:
            ms=[get(r,k,h) for r in good];ls=[v['lossCp'] for v in ms if v['lossCp'] is not None];pairs=[]
            for r,v in zip(good,ms):
                b=get(r,'static',h)['lossCp'];x=v['lossCp']
                if x is not None and b is not None:pairs.append((r['spec']['id'],x-b))
            lev[str(h)]={'top1':avg([v['top1'] for v in ms]),'top3':avg([v['top3'] for v in ms]),'lossCp':avg(ls),'lossCpN':len(ls),'medianLossCp':statistics.median(ls) if ls else None,'lossOver100':avg([v>100 for v in ls]),'missWinningMate':sum(v['missWinningMate'] for v in ms),'pairedVsStatic':cluster_ci(pairs,tag+k+str(h)) if ci else {'n':len(pairs),'mean':avg([v for gid,v in pairs])}}
        rout['policies'][k]=dict(levels=lev,cost=dict(counts),wallSeconds=sum(r['seconds'][k] for r in rows),medianPositionSeconds=statistics.median([r['seconds'][k] for r in rows]) if rows else None,maxPly=max([r['counts'][k]['maxPly'] for r in rows],default=0))
    return rout

def merge(a):
    p=read(a.plan);cfg=config(a,p);assert not cfg['smoke'];rows=[]
    for spec in p['rows']:
        r=read(a.out/(rid(spec)+'.json'));assert r['spec']==spec and r['config']==cfg
        assert r['referenceValid']==reference_valid(r['reference'],r['legal'],DEPTH);b=chess.Board(spec['fen']);assert set(r['legal'])=={m.uci() for m in b.legal_moves}
        assert set(r['policies'])==set(POLICIES) and all(r['counts'][k]['maxPly']<=6 and set(r['policies'][k])==set(map(str,LEVELS)) and all(v['move'] in r['legal'] and all(u in r['legal'] for u in v['top3']) for v in r['policies'][k].values()) for k in POLICIES);rows.append(r)
    assert len(rows)==1000 and len({spec_key(r['spec']) for r in rows})==1000
    out={'schema':'fruitfx-stage13-assessment-v1','config':cfg,'design':{k:v for k,v in p.items() if k!='rows'},'warning':'Panel interno: posiciones nuevas de juegos de validation/test no usados en fase 10; no son 1000 partidas independientes. IC bootstrap por partida; referencia MultiPV profundidad 12, no verdad perfecta. Búsqueda selectiva y sustituto material en jaque congelados; no es torneo ni prueba humana. Costes y tiempos de árbol completo hasta 6, no por horizonte. Mates separados de cp, y referencias inválidas excluidas solo del rendimiento (denominadores visibles).','splits':{}}
    for s in (*SPLITS,'combined'):
        rr=[r for r in rows if s=='combined' or r['spec']['split']==s];out['splits'][s]=summary(rr,s);out['splits'][s]['byPhase']={ph:summary([r for r in rr if r['spec']['phase']==ph],s+ph,False) for ph in PHASES}
    write(a.publish,out);write(a.out/'raw.json',{'plan':p,'rows':rows});print('SUMMARY',[(k,v['positions'],v['validReference'],v['games'],v['rootBestRetained']) for k,v in out['splits'].items()],flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['plan','evaluate','merge']);p.add_argument('--root',type=pathlib.Path,default=ROOT);p.add_argument('--previous-plan',type=pathlib.Path,default=pathlib.Path('work/decision-plan.json'));p.add_argument('--plan',type=pathlib.Path,default=pathlib.Path('work/validation-plan.json'));p.add_argument('--builds',type=pathlib.Path,default=pathlib.Path('work/stage9-build'));p.add_argument('--sf',type=pathlib.Path,default=pathlib.Path('work/sf/stockfish-18-lite-single.js'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/validation-results'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage13/assessment.json'));p.add_argument('--split',choices=SPLITS,default='validation');p.add_argument('--shard',type=int,choices=range(SHARDS),default=0);p.add_argument('--run-id',default='local');p.add_argument('--smoke',action='store_true');a=p.parse_args();{'plan':make_plan,'evaluate':do_evaluate,'merge':merge}[a.mode](a)
