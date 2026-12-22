#!/usr/bin/env python3
"""Tournament: exact stage-13 prefilter at strict 4 plies, versus separate baselines."""
import argparse, hashlib, math, pathlib, random, statistics, time
from collections import Counter, defaultdict
from contextlib import ExitStack
import chess, chess.engine
from build import digest
from engine import Fruit
from evaluate import ROOT, read, write
from stage10 import HASHES
from stage12 import Search, cheap, INSIDE, LEVELS, SHA

SEED=28435; N=100; SHARDS=20; CAP=360; CANDIDATE='prefilter4'
ARMS=('static4','single_local_depth4','original_depth4','original_100ms')
MODELS={k:HASHES[k] for k in ('original','single_local')}
BOOK_SHA='1709c11032fd37410c879be5ec9dfdb247025f6acf0c3a6e7b788e5441a1dc59'
PHASE13_RUN='51077563491'
def hk(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def avg(v):return statistics.mean(v) if v else None

class Strict4(Search):
    """Prune unused horizon-5/6 work, not a new search. Root still screens 10 before retaining 3."""
    def visit4(self,b,remaining,ply=0):
        assert remaining+ply==4 and remaining>=1
        self.c['expanded']+=1
        maxi=b.turn==self.side;screen_width=5 if ply==0 else INSIDE
        moves=sorted(b.legal_moves,key=lambda m:m.uci());self.c['legalGenerated']+=len(moves)
        order=[]
        for m in moves:
            q=0
            if self.policy=='prefilter':
                child=b.copy(stack=True);child.push(m);q,_=cheap(b,child,m);self.c['cheapScreens']+=1
                if child.is_checkmate():q=100000
            order.append((m,q))
        if self.policy=='prefilter':
            order.sort(key=lambda x:(-x[1],x[0].uci()));order=order[:2*screen_width]
        ranked=[]
        for m,q in order:
            b.push(m)
            try:v,t=self.evaluate(b,ply+1)
            finally:b.pop()
            ranked.append((m.uci(),v,t))
        ranked.sort(key=lambda x:(-x[1] if maxi else x[1],x[0]))
        assert ranked
        if remaining==1:return ranked[0][1],[x[0] for x in ranked]
        w=LEVELS[4] if ply==0 else INSIDE
        vals=[]
        for u,v,t in ranked[:w]:
            if not t:
                b.push_uci(u)
                try:v,_=self.visit4(b,remaining-1,ply+1)
                finally:b.pop()
            vals.append((u,v))
        vals.sort(key=lambda x:(-x[1] if maxi else x[1],x[0]))
        return vals[0][1],[u for u,v in vals]
    def run4(self,b):
        assert self.policy in ('static','prefilter')
        v,r=self.visit4(b,4)
        assert self.c['maxPly']<=4
        return {'move':r[0],'top3':r[:3],'cp':v if abs(v)<99800 else None},dict(self.c)

def replay_opening(op):
    b=chess.Board()
    for u in op['moves']:b.push_uci(u)
    assert b.fen()==op['fen'] and not b.outcome(claim_draw=True)
    return b

def make_plan(a):
    book=a.builds/'plan.json';assert digest(book)==BOOK_SHA
    source=read(book);report=a.root.parent/'fruit-lab-data/stage13/assessment.json';d=read(report)
    assert d['config']['runId']==PHASE13_RUN and d['config']['singleLocalSha256']==SHA and d['splits']['combined']['validReference']==1000
    # Use the existing external reserved book, not roots behind the phase-13 selection.
    pool=source['book']['openings']['confirm'];assert len(pool)==350
    letters={l:sorted([r for r in pool if r['eco'].startswith(l)],key=lambda r:hk(r['id'])) for l in 'ABCDE'}
    selected=[]
    while len(selected)<N:
        before=len(selected)
        for l in 'ABCDE':
            if letters[l] and len(selected)<N:selected.append(letters[l].pop(0))
        if len(selected)==before:raise ValueError('Not enough external openings')
    selected.sort(key=lambda r:hk('shard:'+r['id']))
    assert len({r['id'] for r in selected})==len({' '.join(r['fen'].split()[:4]) for r in selected})==N
    for r in selected:replay_opening(r)
    write(a.plan,dict(schema='fruitfx-stage14-plan-v1',seed=SEED,corpusManifestSha256=digest(a.root/'manifest.json'),phase13AssessmentSha256=digest(report),openingSourceSha256=BOOK_SHA,openingBookCommit=source['book']['commit'],modelSha256=MODELS,stage12Sha256=digest(pathlib.Path(__file__).with_name('stage12.py')),n=N,shards=SHARDS,cap=CAP,arms=list(ARMS),openings=selected))
    print('PLAN',len(selected),Counter(r['eco'][0] for r in selected),len({r['eco'] for r in selected}),'ECO',flush=True)

def config(a,p):
    return dict(runId=a.run_id,planSha256=digest(a.plan),corpusManifestSha256=p['corpusManifestSha256'],modelSha256=MODELS,stage12Sha256=p['stage12Sha256'],strictHorizon=4,rootScreen=10,rootWidth=3,innerScreen=4,innerWidth=2,cap=CAP,smoke=a.smoke)

def verify_files(a,p):
    assert p['schema']=='fruitfx-stage14-plan-v1' and p['modelSha256']==MODELS and len(p['openings'])==N and p['arms']==list(ARMS) and p['cap']==CAP
    assert p['corpusManifestSha256']==digest(a.root/'manifest.json') and p['stage12Sha256']==digest(pathlib.Path(__file__).with_name('stage12.py'))
    for k,h in MODELS.items():
        f=a.builds/k/'src/fruit';assert digest(f)==h;f.chmod(0o755)

def stat_engine(stack,a):
    return stack.enter_context(Fruit(a.builds/'single_local/src/fruit',timeout=60))

def native_engine(stack,a,k):
    model='single_local' if k.startswith('single_local') else 'original'
    e=stack.enter_context(chess.engine.SimpleEngine.popen_uci(str((a.builds/model/'src/fruit').resolve()),timeout=120))
    e.configure({q:v for q,v in {'Hash':64,'Threads':1,'OwnBook':False,'Ponder':False}.items() if q in e.options and q not in ('Ponder',)})
    return e

def compare_equivalence(a):
    p=read(a.plan);verify_files(a,p)
    with Fruit(a.builds/'single_local/src/fruit',timeout=60) as e:
        for op in p['openings'][:2]:
            b=replay_opening(op)
            for mode in ('prefilter','static'):
                old,_=Search(e,b,mode).run(b)
                new,c=Strict4(e,b,mode).run4(b)
                assert old['4']==new,(op['id'],mode,old['4'],new)
                print('EXACT PHASE13 EQUIVALENCE',op['id'],mode,new,c['maxPly'],flush=True)

def play_game(e,op,arm,white,cap):
    b=replay_opening(op);moves=op['moves'][:];token=object()
    stats={k:Counter() for k in (CANDIDATE,arm)}
    for _ in range(cap):
        if b.outcome(claim_draw=True):break
        k=CANDIDATE if b.turn==white else arm;start=time.perf_counter()
        if k in (CANDIDATE,'static4'):
            mode='prefilter' if k==CANDIDATE else 'static';res,c=Strict4(e[k],b,mode).run4(b);mv=chess.Move.from_uci(res['move'])
            stats[k].update({f:v for f,v in c.items() if f!='maxPly'})
            stats[k]['maxPly']=max(stats[k]['maxPly'],c['maxPly'])
        else:
            limit=chess.engine.Limit(time=.1) if k=='original_100ms' else chess.engine.Limit(depth=4)
            res=e[k].play(b,limit,game=token,info=chess.engine.INFO_BASIC)
            mv=res.move;stats[k]['nodes']+=res.info.get('nodes',0);stats[k]['reportedDepthSum']+=res.info.get('depth',0)
        stats[k]['seconds']+=time.perf_counter()-start;stats[k]['turns']+=1
        assert mv in b.legal_moves,(k,mv,b.fen());b.push(mv);moves.append(mv.uci())
    o=b.outcome(claim_draw=True);s=None if o is None else .5 if o.winner is None else float(o.winner==white)
    return dict(opening=op['id'],eco=op['eco'],aWhite=white,score=s,termination=o.termination.name if o else 'ply-cap',moves=moves,fen=b.fen(),stats={k:dict(v) for k,v in stats.items()})

def match(a):
    p=read(a.plan);verify_files(a,p);cfg=config(a,p);ops=p['openings'][a.shard::SHARDS];cap=CAP
    if a.smoke:ops=ops[:1];cap=6
    path=a.out/f'match-{a.arm}-{a.shard}.json';rows=[]
    if path.exists():
        old=read(path);assert old['config']==cfg and old['arm']==a.arm;rows=old['games']
    done={(r['opening'],r['aWhite']) for r in rows};expected={(r['id'],w) for r in ops for w in (True,False)}
    assert len(done)==len(rows) and done<=expected
    with ExitStack() as stack:
        engines={CANDIDATE:stat_engine(stack,a),a.arm:stat_engine(stack,a) if a.arm=='static4' else native_engine(stack,a,a.arm)}
        for i,op in enumerate(ops):
            for white in ((True,False) if (i+a.shard)%2==0 else (False,True)):
                if (op['id'],white) in done:continue
                r=play_game(engines,op,a.arm,white,cap);rows.append(r)
                write(path,dict(config=cfg,arm=a.arm,games=rows))
                print('GAME',a.arm,a.shard,op['id'],white,r['score'],r['termination'],len(r['moves'])-len(op['moves']),flush=True)

def elo(p):
    return None if p is None or not 0<p<1 else 400*math.log10(p/(1-p))

def stats(rows,arm):
    w=sum(r['score']==1 for r in rows);d=sum(r['score']==.5 for r in rows);l=sum(r['score']==0 for r in rows);u=len(rows)-w-d-l
    p=(w+.5*d)/(w+d+l) if w+d+l else None
    groups=defaultdict(list)
    for r in rows:groups[r['eco']].append(r)
    blocks=[(sum(r['score'] for r in g if r['score'] is not None),sum(r['score'] is not None for r in g)) for _,g in sorted(groups.items())]
    rng=random.Random(hk(arm));draws=[]
    for _ in range(5000):
        draw=rng.choices(blocks,k=len(blocks));s=sum(t for t,n in draw);n=sum(n for t,n in draw)
        if n:draws.append(s/n)
    draws.sort();ci=[draws[int(.025*(len(draws)-1))],draws[int(.975*(len(draws)-1))]] if draws else None
    bounds=[(w+.5*d)/len(rows),(w+.5*d+u)/len(rows)]
    totals={}
    for k in (CANDIDATE,arm):
        c=Counter()
        for r in rows:c.update({k1:v for k1,v in r['stats'][k].items() if k1!='maxPly'})
        totals[k]={**c,'secondsPerMove':c['seconds']/c['turns'] if c['turns'] else None,'maxPly':max((r['stats'][k].get('maxPly',0) for r in rows),default=0)}
    return dict(opponent=arm,games=len(rows),openings=len({r['opening'] for r in rows}),ecoClusters=len(groups),wins=w,draws=d,losses=l,unresolved=u,scoreResolved=p,scoreBounds=bounds,scoreCI95=ci,relativeElo=elo(p),relativeEloCI95=[elo(x) for x in ci] if ci else None,eloWorstBestUnresolved=[elo(v) for v in bounds],terminationCounts=dict(Counter(r['termination'] for r in rows)),stats=totals)

def merge(a):
    p=read(a.plan);cfg=config(a,p);assert not a.smoke;assert len(p['openings'])==N
    allrows={};out=[]
    for arm in ARMS:
        rows=[]
        for i in range(SHARDS):
            d=read(a.out/f'match-{arm}-{i}.json');assert d['config']==cfg and d['arm']==arm
            ops={o['id']:o for o in p['openings'][i::SHARDS]};expected={(k,w) for k in ops for w in (True,False)}
            assert len(d['games'])==len(expected) and {(r['opening'],r['aWhite']) for r in d['games']}==expected
            for r in d['games']:
                op=ops[r['opening']];n=len(op['moves']);assert r['moves'][:n]==op['moves'] and r['eco']==op['eco']
                b=chess.Board()
                for u in r['moves']:b.push_uci(u)
                o=b.outcome(claim_draw=True);s=None if o is None else .5 if o.winner is None else float(o.winner==r['aWhite'])
                assert b.fen()==r['fen'] and r['score']==s and r['termination']==(o.termination.name if o else 'ply-cap')
                assert n<=len(r['moves'])<=n+CAP and (o is not None or len(r['moves'])==n+CAP)
                assert sum(t['turns'] for t in r['stats'].values())==len(r['moves'])-n and r['stats'][CANDIDATE].get('maxPly',0)<=4
                if arm=='static4':assert r['stats'][arm].get('maxPly',0)<=4
                rows.append(r)
        assert len(rows)==N*2
        allrows[arm]=rows;out.append(stats(rows,arm))
    write(a.publish,dict(schema='fruitfx-stage14-elo-v1',config=cfg,design={k:v for k,v in p.items() if k!='openings'},candidate=CANDIDATE,results=out,warning='Elo relativo por enfrentamiento, no Elo FIDE/CCRL. El candidato es Single Local + prefiltro + 4 semijugadas estrictas. Control estático misma evaluación y horizonte sin prefiltro. Búsqueda nativa profundidad 4 nominal (puede extender), y Fruit 100 ms por jugada como comparación histórica; no son presupuestos de tiempo iguales. IC por clúster ECO; partidas sin resolver al límite no se cuentan como tablas y se reportan límites extremos.'))
    write(a.out/'raw.json',dict(plan=p,config=cfg,games=allrows))
    print('SUMMARY',[(x['opponent'],x['wins'],x['draws'],x['losses'],x['unresolved'],x['relativeElo']) for x in out],flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['plan','equivalence','match','merge']);p.add_argument('--root',type=pathlib.Path,default=ROOT);p.add_argument('--builds',type=pathlib.Path,default=pathlib.Path('work/stage9-build'));p.add_argument('--plan',type=pathlib.Path,default=pathlib.Path('work/elo-plan.json'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/elo-results'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage14/assessment.json'));p.add_argument('--arm',choices=ARMS,default=ARMS[0]);p.add_argument('--shard',type=int,choices=range(SHARDS),default=0);p.add_argument('--run-id',default='local');p.add_argument('--smoke',action='store_true');a=p.parse_args();{'plan':make_plan,'equivalence':compare_equivalence,'match':match,'merge':merge}[a.mode](a)
