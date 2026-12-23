#!/usr/bin/env python3
"""SLS: frozen evaluation, human-computable selective search hypotheses."""
import argparse, collections, hashlib, math, pathlib, random, statistics, time
from contextlib import ExitStack
import chess, chess.engine
from build import digest
from engine import Fruit
from evaluate import read, write
from stage12 import cheap as old_cheap
from stage14 import Strict4
from single_local_ledger import MATERIAL_SL, pst_value
from stage15 import static1, measures, replay, paired_estimate, BANDS
from stage18 import tournament_stats

SEED=28440
MODEL_SHA='237b8f5e691cbddb5853a1d350489bb2b0dc1fe6228e3be1392f4a06e697deaf'
PLAN18_SHA='623e387f242488a518304ee3a8005c5c30b17d6686ff44648c848a8b54284964'
BUILD18_SHA='03c94d1a7197b8b4eddcebd3fba628d8aea354589f848a3a19f0911f7aafb31b'
REF18_SHA='e35798f85f77bca441ebe4d6143c2dd19f6627ab5cb8d8838a2cfa09122795fa'
PLAN16_SHA='b9c031987ebfd109f2fc7b27546abacbb98699e479070b50a268ed32978193f5'
QUOTAS={'reykjavik2025':20,'europe2025':20,'samarkand2026':80}
N=sum(QUOTAS.values()); DEC_SHARDS=24; MATCH_SHARDS=12; CAP=320
MATE=100000
PRIMARY='guard4'
POLICIES={
 'line4':{'rootScreen':6,'rootWidth':3,'ownScreen':2,'replyScreen':2,'replyWidth':1,'risk':False,'rescue':False,'maxDepth':4},
 'guard4':{'rootScreen':8,'rootWidth':3,'ownScreen':2,'replyScreen':3,'replyWidth':2,'risk':True,'rescue':True,'maxDepth':4},
 'adaptive6':{'rootScreen':8,'rootWidth':3,'ownScreen':2,'replyScreen':3,'replyWidth':2,'risk':True,'rescue':True,'maxDepth':6},
}
NATIVE={'native2':2,'native4':4,'native6':6}
ARMS=('static1','legacy4',*POLICIES,*NATIVE,'native250ms')
PAIRS={'line4_legacy4':('line4','legacy4'),'guard4_legacy4':('guard4','legacy4'),'adaptive6_legacy4':('adaptive6','legacy4'),
       'guard4_native4':('guard4','native4'),'adaptive6_native4':('adaptive6','native4'),'guard4_native2':('guard4','native2')}
COST_KEYS=('expanded','legalGenerated','cheapScreens','scored','fullStaticCalls','checkFallback','terminal','forcingRescues','threatProbes','threatenedPieces','extensions','maxPly')
def require(cond,msg):
    if not cond: raise ValueError(msg)
def hk(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def mean(x):return statistics.mean(x) if x else None
def fen4(b):return ' '.join(b.fen().split()[:4])
def key(f):return ' '.join(f.split()[:4])
def binary(a):return a.ready/'bin/patterns__pst_q'
def prepare(a):
    for f,h in [(a.ready/'plan.json',PLAN18_SHA),(a.ready/'builds.json',BUILD18_SHA),(a.ready/'reference.json',REF18_SHA),(binary(a),MODEL_SHA),(a.source16,PLAN16_SHA)]:
        require(digest(f)==h,'Input checksum '+str(f))
    binary(a).chmod(0o755)
    p18=read(a.ready/'plan.json');p16=read(a.source16)
    used={o['id'] for o in p18['openings']};oldfamilies={o['family'] for o in p18['openings']}
    banned={key(o['fen']) for o in p18['openings']}|{key(r['fen']) for r in p16['rows']}
    best={}
    for r in p16['rows']:
        if r['split']=='train' and r['game'] not in used and (r['game'] not in best or r['ply']>best[r['game']]['ply']):best[r['game']]=r
    pool=collections.defaultdict(list)
    for gid,r in best.items():
        b=chess.Board();family=None;opts=[]
        for i,u in enumerate(r['history'][:24],1):
            b.push_uci(u)
            if i==6:family=fen4(b)
            if i not in (12,14,16,18,20,22,24):continue
            diff=sum(w*(len(b.pieces(t,True))-len(b.pieces(t,False))) for t,w in ((1,100),(2,325),(3,325),(4,500),(5,1000)))
            if abs(diff)<=100 and not b.is_check() and not b.is_game_over(claim_draw=True) and fen4(b) not in banned:
                opts.append({'id':gid,'event':r['eventGroup'],'family':family,'moves':r['history'][:i],'fen':b.fen(),'materialDifferenceCp':diff})
        if opts:pool[r['eventGroup']].append(min(opts,key=lambda x:hk(gid+str(len(x['moves'])))))
    chosen=[];families=set();seen=set(banned)
    print("ELIGIBLE", {k:(len(v),len({o["family"] for o in v}),len({o["family"] for o in v}-oldfamilies)) for k,v in pool.items()},flush=True)
    for event,q in QUOTAS.items():
        for o in sorted(pool[event],key=lambda x:(x['family'] in oldfamilies,hk(x['id']))):
            if o['family'] in families or key(o['fen']) in seen:continue
            chosen.append(o);families.add(o['family']);seen.add(key(o['fen']))
            if sum(x['event']==event for x in chosen)==q:break
        require(sum(x['event']==event for x in chosen)==q,'Insufficient opening families '+event)
    require(len(chosen)==N==len(families),'opening diversity')
    refs=read(a.ready/'reference.json');require(len(refs)==1191==len({r['spec']['id'] for r in refs}),'reference coverage')
    write(a.ready/'search-plan.json',{'schema':'fruitfx-stage19-plan-v1','seed':SEED,'modelSHA256':MODEL_SHA,'sourcePlan18SHA256':PLAN18_SHA,'sourcePlan16SHA256':PLAN16_SHA,'referenceSHA256':REF18_SHA,'openings':sorted(chosen,key=lambda o:hk('order:'+o['id'])),'testPositions':len(refs),'families':len(families),'familiesNotInStage18':len(families-oldfamilies),'arms':list(ARMS),'policies':POLICIES,'pairs':{k:list(v) for k,v in PAIRS.items()},'cap':CAP,'decisionShards':DEC_SHARDS,'matchShards':MATCH_SHARDS})
    print('PLAN',len(chosen),'openings',len(families),'distinct families, new vs phase18',len(families-oldfamilies),len(refs),'test positions',flush=True)

def setup(a):
    p=read(a.ready/'search-plan.json')
    require(p['schema']=='fruitfx-stage19-plan-v1' and p['seed']==SEED and p['policies']==POLICIES and p['arms']==list(ARMS) and p['pairs']=={k:list(v) for k,v in PAIRS.items()} and p['cap']==CAP and len(p['openings'])==N,'Plan mismatch')
    require(digest(binary(a))==MODEL_SHA and digest(a.ready/'reference.json')==REF18_SHA,'frozen input mismatch')
    cfg={'runId':a.run_id,'planSHA256':digest(a.ready/'search-plan.json'),'modelSHA256':MODEL_SHA,'referenceSHA256':REF18_SHA,'codeSHA256':digest(pathlib.Path(__file__)),'smoke':a.smoke}
    return p,cfg

def value(p):return MATERIAL_SL[p.piece_type] if p else 0
def pst(p,s):
    return 0 if p is None or p.piece_type==chess.QUEEN else pst_value(p,s)
def attacker_cost(b,squares):
    # Kings count as expensive attackers, never as zero-value material.
    return min((10000 if b.piece_type_at(s)==chess.KING else MATERIAL_SL[b.piece_type_at(s)] for s in squares),default=10000)
def order_move(b,m,c):
    """Economical local ordering. Push/pop only this move; no hidden lookahead."""
    side=b.turn;sgn=1 if side else -1;piece=b.piece_at(m.from_square);victim=b.piece_at(m.to_square)
    victim_sq=m.to_square
    if b.is_en_passant(m):
        victim_sq=m.to_square+(-8 if side else 8);victim=b.piece_at(victim_sq)
    gain=value(victim)+(MATERIAL_SL[m.promotion]-85 if m.promotion else 0)
    castle=b.is_castling(m);cap=b.is_capture(m)
    b.push(m)
    try:
        moved=b.piece_at(m.to_square)
        delta=sgn*(pst(moved,m.to_square)-pst(piece,m.from_square)-pst(victim,victim_sq))
        attackers=b.attackers(not side,m.to_square);defenders=b.attackers(side,m.to_square)
        danger=0
        if moved.piece_type!=chess.KING and attackers:
            danger=value(moved) if not defenders else max(0,value(moved)-attacker_cost(b,attackers))
        check=b.is_check();mate=check and b.is_checkmate()
        f=bool(check or m.promotion or (cap and gain>=danger))
        q=gain+delta-danger+30*check+10*castle
        c['cheapScreens']+=1
        return (m,1000000 if mate else q,f,bool(check or m.promotion or cap),mate)
    finally:b.pop()
def threat_gain(b,c):
    """One visible geometric threat: maximum net material gain for mover.
    This is NOT SEE or legal search; pinned attackers may overstate threats.
    Count each target inspected, including those not actually attacked.
    """
    c['threatProbes']+=1
    if b.is_check():return 0
    side=b.turn;best=0
    for sq in chess.SquareSet(b.occupied_co[not side] & ~b.kings):
        c['threatenedPieces']+=1
        p=b.piece_at(sq);attackers=b.attackers(side,sq)
        if not attackers:continue
        # A king capture of a defended piece is not a viable geometric gain.
        defenders=b.attackers(not side,sq)
        g=value(p) if not defenders else max(0,value(p)-attacker_cost(b,attackers))
        best=max(best,g)
    return best

def material(b,side):
    return sum(w*(len(b.pieces(t,side))-len(b.pieces(t,not side))) for t,w in MATERIAL_SL.items() if t!=chess.KING)
def reserve(order,limit,c):
    """Keep best scored moves and, if absent, one plausible forcing move."""
    result=list(order[:limit])
    if len(result)>1 and not any(x[2] for x in result):
        f=next((x for x in order if x[2]),None)
        if f is not None:result[-1]=f;c['forcingRescues']+=1
    return result

class Compact:
    def __init__(self,e,b,policy):
        self.e=e;self.side=b.turn;self.spec=POLICIES[policy];self.c=collections.Counter();self.root_screen=[];self.root_kept=[]
    def evaluate(self,b,ply):
        c=self.c;c['scored']+=1;c['maxPly']=max(c['maxPly'],ply)
        require(ply<=self.spec['maxDepth'],'depth limit')
        out=b.outcome(claim_draw=False);sgn=1 if b.turn==self.side else -1
        if out is not None:
            c['terminal']+=1
            return (0 if out.winner is None else (MATE-ply if out.winner==self.side else -MATE+ply),True,0)
        if b.is_check():
            c['checkFallback']+=1
            # An in-check leaf is not stable. No unofficial Fruit static value.
            return material(b,self.side),False,0
        s=self.e.static(b);require(s['cp'] is not None,'SLS evaluation missing');c['fullStaticCalls']+=1
        g=threat_gain(b,c) if self.spec['risk'] else 0
        return s['cp']*(1 if self.side else -1)+sgn*(g//2),False,g
    def visit(self,b,ply=0):
        spec=self.spec;c=self.c;c['expanded']+=1
        maxi=b.turn==self.side
        # At extension plies, follow one line only; both sides still select from two moves.
        width=spec['rootWidth'] if ply==0 else 1 if maxi or ply>=4 else spec['replyWidth']
        screen=spec['rootScreen'] if ply==0 else 2 if ply>=4 else spec['ownScreen'] if maxi else spec['replyScreen']
        moves=list(b.legal_moves);c['legalGenerated']+=len(moves);require(moves,'terminal branch expanded')
        order=sorted([order_move(b,m,c) for m in moves],key=lambda x:(-x[1],x[0].uci()))
        screened=reserve(order,screen,c) if spec['rescue'] else order[:screen]
        if ply==0:self.root_screen=[x[0].uci() for x in screened]
        ranked=[]
        for m,q,f,tactical,mate in screened:
            b.push(m)
            try:v,t,g=self.evaluate(b,ply+1);unstable=tactical or b.is_check() or g>=85
            finally:b.pop()
            ranked.append((m,v,f,t,g,unstable))
        ranked.sort(key=lambda x:(-x[1] if maxi else x[1],x[0].uci()))
        # At final ply return best of every screened move; at adaptive depth 4,
        # only the retained candidates may extend, to cap mental branching.
        if ply+1==spec['maxDepth'] or (ply+1==4 and spec['maxDepth']==4):
            r=ranked[0];return r[1],[r[0].uci()]
        selected=reserve(ranked,width,c) if spec['rescue'] else ranked[:width]
        if ply==0:self.root_kept=[x[0].uci() for x in selected]
        vals=[]
        for m,v,f,t,g,unstable in selected:
            pv=[]
            extend=ply+1<4 or (spec['maxDepth']==6 and (ply+1==5 or (ply+1==4 and unstable)))
            if not t and extend:
                if ply+1==4:c['extensions']+=1
                b.push(m)
                try:v,pv=self.visit(b,ply+1)
                finally:b.pop()
            vals.append((v,[m.uci(),*pv]))
        vals.sort(key=lambda x:(-x[0] if maxi else x[0],x[1][0]))
        return vals[0]
    def run(self,b):
        v,pv=self.visit(b)
        return pv[0],{'pv':pv,'value':v,'screenedRoot':self.root_screen,'retainedRoot':self.root_kept},dict(self.c)

class Legacy(Strict4):
    """Earlier phase-14 exact prefilter, now run with the frozen SLS evaluator.
    Its cheap order retains historical queen PST; only this control does so.
    """
    def __init__(self,e,b):
        super().__init__(e,b,'prefilter')
        self.root_screen=[];self.root_kept=[]
    def visit4(self,b,remaining,ply=0):
        # Mirror phase14 exactly and instrument root sets.
        if ply:return super().visit4(b,remaining,ply)
        self.c['expanded']+=1
        order=[]
        moves=sorted(b.legal_moves,key=lambda m:m.uci());self.c['legalGenerated']+=len(moves)
        for m in moves:
            child=b.copy(stack=True);child.push(m);q,_=old_cheap(b,child,m);self.c['cheapScreens']+=1
            if child.is_checkmate():q=100000
            order.append((m,q))
        order.sort(key=lambda x:(-x[1],x[0].uci()));order=order[:10]
        self.root_screen=[m.uci() for m,q in order];ranked=[]
        for m,q in order:
            b.push(m)
            try:v,t=self.evaluate(b,1)
            finally:b.pop()
            ranked.append((m.uci(),v,t))
        ranked.sort(key=lambda x:(-x[1],x[0]));self.root_kept=[u for u,v,t in ranked[:3]]
        vals=[]
        for u,v,t in ranked[:3]:
            if not t:
                b.push_uci(u)
                try:v,_=super().visit4(b,3,1)
                finally:b.pop()
            vals.append((u,v))
        vals.sort(key=lambda x:(-x[1],x[0]));return vals[0][1],[u for u,v in vals]

def native(stack,a):
    e=stack.enter_context(chess.engine.SimpleEngine.popen_uci(str(binary(a).resolve()),timeout=120))
    e.configure({k:v for k,v in {'Hash':64,'Threads':1,'OwnBook':False}.items() if k in e.options})
    return e
def choose(a,k,b,stat,nat,token=None):
    start=time.perf_counter()
    info={}
    if k=='static1':
        u=static1(stat,b);c={'scored':b.legal_moves.count(),'maxPly':1}
        # static1 control scores all legal moves; no instrumentation of its check fallbacks here.
    elif k=='legacy4':
        q=Legacy(stat,b);r,c=q.run4(b);u=r['move'];info={'screenedRoot':q.root_screen,'retainedRoot':q.root_kept}
    elif k in POLICIES:
        u,info,c=Compact(stat,b,k).run(b)
    else:
        limit=chess.engine.Limit(time=.01 if a.smoke else .25) if k=='native250ms' else chess.engine.Limit(depth=NATIVE[k])
        r=nat.play(b,limit,game=object() if token is None else token,info=chess.engine.INFO_BASIC);u=r.move.uci();c={q:r.info.get(q,0) for q in ('nodes','depth')}
    require(chess.Move.from_uci(u) in b.legal_moves,'illegal choice '+k)
    c['seconds']=time.perf_counter()-start
    return u,info,c

def selftest(a):
    setup(a)
    with Fruit(binary(a),timeout=60) as e:
        initial=chess.Board()
        positions=[initial,chess.Board('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1'),chess.Board('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1'),
                   chess.Board('4k2r/P7/8/8/8/8/8/R3K2R w KQk - 0 1'),chess.Board('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1')]
        for b in positions:
            require(b.is_valid() and not b.is_game_over(),'test FEN')
            before=b.fen()
            for k in ('legacy4',*POLICIES):
                result,info,c=choose(a,k,b,e,None)
                require(b.fen()==before and not b.move_stack,'board mutation')
                require(c['maxPly']<= (4 if k=='legacy4' else POLICIES[k]['maxDepth']),'test max ply')
                if b==positions[1]:
                    b.push_uci(result);require(b.is_checkmate(),'mate in one missed '+k);b.pop()
                if k=='legacy4':
                    old,_=Strict4(e,b,'prefilter').run4(b);require(result==old['move'],'legacy reproduction')
                else:
                    pv=info['pv'];require(pv[0]==result and len(pv)<=POLICIES[k]['maxDepth'],'PV limit')
                    copy=b.copy()
                    for u in pv:copy.push_uci(u)
                print('TEST',k,b.fen(),result,c['scored'],c['maxPly'],flush=True)
def decision(a):
    p,cfg=setup(a);refs=read(a.ready/'reference.json')[a.shard::DEC_SHARDS]
    if a.smoke:refs=refs[:1]
    f=a.out/f'decision-{a.shard}.json';rows=[]
    if f.exists():
        d=read(f);require(d['config']==cfg,'checkpoint config');rows=d['rows']
    done={r['id'] for r in rows};require(len(done)==len(rows) and done<={r['spec']['id'] for r in refs},'checkpoint ids')
    with ExitStack() as stack:
        e=stack.enter_context(Fruit(binary(a),timeout=60));nat=native(stack,a)
        for r in refs:
            s=r['spec']
            if s['id'] in done:continue
            b=replay(s);picks={};info={};cost={}
            for k in sorted(ARMS,key=lambda k:hk(s['id']+k)):
                picks[k],info[k],cost[k]=choose(a,k,b,e,nat)
            rows.append({'id':s['id'],'picks':picks,'info':info,'cost':cost});write(f,{'config':cfg,'rows':rows})
            print('DECISION',s['id'],{k:cost[k].get('scored') for k in POLICIES},flush=True)
def q90(v):return sorted(v)[math.ceil(.9*len(v))-1] if v else None
def panel(rows):
    out={}
    for k in ('human',*ARMS):
        v=[r['metrics'][k] for r in rows];cp=[x['cp'] for x in v if x['cp'] is not None]
        x={'positions':len(v),'meanWdlLoss':mean([q['loss'] for q in v]),'meanCpLoss':mean(cp),'cpN':len(cp),'medianCpLoss':statistics.median(cp) if cp else None,'lossOver100Cp':mean([q>100 for q in cp]),'wdlLossOver20pp':mean([q['loss']>.2 for q in v]),'top1':mean([q['top1'] for q in v]),'matesMissed':sum(q['mateMissed'] for q in v)}
        if k!='human':
            cs=[r['cost'][k] for r in rows]
            x['cost']={q:{'mean':mean(vals),'median':statistics.median(vals),'p90':q90(vals),'max':max(vals)} for q in (*COST_KEYS,'seconds','nodes','depth') if (vals:=[z[q] for z in cs if q in z])}
            # Counter fields absent in individual rows mean zero for instrumented policies.
            if k in ('legacy4',*POLICIES):
                x['cost']={q:{'mean':mean(vals),'median':statistics.median(vals),'p90':q90(vals),'max':max(vals)} for q in (*COST_KEYS,'seconds') if (vals:=[z.get(q,0) for z in cs])}
                for field in ('screenedRoot','retainedRoot'):
                    x[field+'BestRetained']=mean([any(r['reference'][u]==r['bestReference'] or (r['reference'][u]['cp'],r['reference'][u]['mate'])==(r['bestReference']['cp'],r['bestReference']['mate']) for u in r['info'][k][field]) for r in rows])
            x['sameAsLegacy4']=mean([r['picks'][k]==r['picks']['legacy4'] for r in rows])
        out[k]=x
    contrasts={}
    for k in POLICIES:
        by=collections.defaultdict(list)
        for r in rows:by[r['spec']['player']['id']].append(r['metrics'][k]['loss']-r['metrics']['legacy4']['loss'])
        vals=[mean(v) for v in by.values()];rng=random.Random(SEED);boots=sorted(mean(rng.choices(vals,k=len(vals))) for _ in range(2000)) if vals else []
        ci=[boots[49],boots[1949]] if boots else None
        base=out['legacy4']['cost']['fullStaticCalls']['mean'];calls=out[k]['cost']['fullStaticCalls']['mean']
        contrasts[k]={'playerPairedWdlDelta':mean(vals),'ci95':ci,'players':len(vals),'fullStaticReduction':1-calls/base if base else None}
    return {'positions':len(rows),'models':out,'vsLegacy4':contrasts}
def merge_decision(a):
    p,cfg=setup(a);refs=read(a.ready/'reference.json');rows=[]
    from stage10 import rank_value
    for sh in range(DEC_SHARDS):
        f=read(a.out/f'decision-{sh}.json');require(f['config']==cfg,'decision provenance')
        rr={r['spec']['id']:r for r in refs[sh::DEC_SHARDS]}
        require(len(f['rows'])==len(rr) and {r['id'] for r in f['rows']}==set(rr),'decision coverage')
        for q in f['rows']:
            r={**rr[q['id']],**q};b=replay(r['spec'])
            require(set(r['picks'])==set(ARMS) and all(chess.Move.from_uci(u) in b.legal_moves for u in r['picks'].values()),'decision replay')
            for k in POLICIES:require(r['cost'][k]['maxPly']<=POLICIES[k]['maxDepth'],'decision horizon')
            r['metrics']=measures(r);r['bestReference']=max(r['reference'].values(),key=rank_value);r['inCheck']=b.is_check();rows.append(r)
    require(len(rows)==1191,'test total')
    panels={'all':panel(rows),**{ph:panel([r for r in rows if r['spec']['phase']==ph]) for ph in ('opening','middle','end')},'inCheck':panel([r for r in rows if r['inCheck']]),'notInCheck':panel([r for r in rows if not r['inCheck']])}
    groups={band:[r for r in rows if r['spec']['band']==band] for band in BANDS}
    write(a.publish/'decision.json',{'schema':'fruitfx-stage19-decision-v1','config':cfg,'policies':POLICIES,'panels':panels,'equivalence':{k:paired_estimate(groups,k) for k in ARMS},'warning':'Panel test fase 16 reutilizado, referencia Stockfish 18 Lite profundidad 14 (todas las jugadas). SLS congelado. Conteos de evaluaciones completas, filtros y piezas inspeccionadas son proxies distintos de carga humana, no tiempo humano. Nativa puede extender profundidad. Equivalencia FIDE descriptiva, no rating competitivo. IC por jugador exploratorio; no ajustar variantes con este panel.'})
    write(a.out/'decisions-raw.json',{'config':cfg,'rows':rows})
def opening(o):
    b=chess.Board()
    for u in o['moves']:b.push_uci(u)
    require(b.fen()==o['fen'] and not b.is_game_over(claim_draw=True),'opening replay')
    return b
def match(a):
    p,cfg=setup(a);pair=PAIRS[a.pair];ops=p['openings'][a.shard::MATCH_SHARDS];cap=CAP
    if a.smoke:ops=ops[:1];cap=8
    f=a.out/f'match-{a.pair}-{a.shard}.json';rows=[]
    if f.exists():
        d=read(f);require(d['config']==cfg and d['pair']==list(pair),'match checkpoint');rows=d['games']
    expected={(o['id'],w) for o in ops for w in (True,False)};done={(r['opening'],r['aWhite']) for r in rows}
    require(len(done)==len(rows) and done<=expected,'match checkpoint coverage')
    with ExitStack() as stack:
        e=stack.enter_context(Fruit(binary(a),timeout=60));nat=native(stack,a) if any(k in NATIVE for k in pair) else None
        for i,o in enumerate(ops):
            for w in ((True,False) if (i+a.shard)%2==0 else (False,True)):
                if (o['id'],w) in done:continue
                b=opening(o);stats={k:collections.Counter() for k in pair};token=object()
                for _ in range(cap):
                    if b.outcome(claim_draw=True):break
                    k=pair[0] if b.turn==w else pair[1];u,_,c=choose(a,k,b,e,nat,token)
                    stats[k].update({f:v for f,v in c.items() if f not in ('maxPly','depth')});stats[k]['turns']+=1
                    if 'maxPly' in c:stats[k]['maxPly']=max(stats[k]['maxPly'],c['maxPly'])
                    if 'depth' in c:stats[k]['reportedDepthSum']+=c['depth']
                    b.push_uci(u)
                z=b.outcome(claim_draw=True);score=None if z is None else .5 if z.winner is None else float(z.winner==w)
                r={'opening':o['id'],'family':o['family'],'aWhite':w,'score':score,'termination':z.termination.name if z else 'ply-cap','moves':[m.uci() for m in b.move_stack],'fen':b.fen(),'stats':{k:dict(v) for k,v in stats.items()}}
                rows.append(r);write(f,{'config':cfg,'pair':list(pair),'games':rows})
                print('MATCH',a.pair,o['id'],w,score,r['termination'],flush=True)
def merge_match(a):
    p,cfg=setup(a);reports={};raw={};ops={o['id']:o for o in p['openings']}
    for pair_id,pair in PAIRS.items():
        rows=[]
        for sh in range(MATCH_SHARDS):
            f=read(a.out/f'match-{pair_id}-{sh}.json');require(f['config']==cfg and f['pair']==list(pair),'match provenance')
            expected={(o['id'],w) for o in p['openings'][sh::MATCH_SHARDS] for w in (True,False)}
            require(len(f['games'])==len(expected) and {(r['opening'],r['aWhite']) for r in f['games']}==expected,'match coverage')
            for r in f['games']:
                o=ops[r['opening']];b=chess.Board();prefix=o['moves'];require(r['moves'][:len(prefix)]==prefix and r['family']==o['family'],'match opening')
                for u in r['moves']:b.push_uci(u)
                z=b.outcome(claim_draw=True);s=None if z is None else .5 if z.winner is None else float(z.winner==r['aWhite'])
                n=len(r['moves'])-len(prefix)
                require(b.fen()==r['fen'] and s==r['score'] and r['termination']==(z.termination.name if z else 'ply-cap') and (z is not None or n==CAP) and n<=CAP,'game replay')
                require(sum(t['turns'] for t in r['stats'].values())==n,'turn counts')
                for k in pair:
                    if k not in NATIVE:require(r['stats'][k].get('maxPly',0)<= (4 if k=='legacy4' else POLICIES[k]['maxDepth']),'match horizon')
            rows+=f['games']
        summary=tournament_stats(rows,1 if pair_id=='guard4_legacy4' else len(PAIRS)-1)
        counts={}
        for k in pair:
            c=collections.Counter()
            for r in rows:c.update({q:v for q,v in r['stats'][k].items() if q!='maxPly'})
            counts[k]={'totals':dict(c),'perMove':{q:v/c['turns'] for q,v in c.items() if q!='turns'} if c['turns'] else {},'maxPly':max(r['stats'][k].get('maxPly',0) for r in rows)}
        reports[pair_id]={'pair':list(pair),**summary,'cost':counts};raw[pair_id]=rows
    write(a.publish/'tournament.json',{'schema':'fruitfx-stage19-tournament-v1','config':cfg,'plan':{k:v for k,v in p.items() if k!='openings'},'games':sum(len(v) for v in raw.values()),'primary':'guard4_legacy4','results':reports,'warning':'Elo relativo del primer brazo contra el segundo, sin rating FIDE. 120 familias distintas entre sí; juegos y FEN nuevos respecto a fase 18, algunas familias pueden repetirse; prefijos train de fase 16, ambos colores, sin adjudicación por evaluación. Controles nativos nominales no tienen límite estricto de semijugadas y no equivalen a igual esfuerzo humano. Margen conservador -10 Elo; cribado, no confirmación independiente de un candidato seleccionado.'})
    write(a.out/'tournament-raw.json',{'config':cfg,'plan':p,'results':raw})
def main():
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('prepare','selftest','decision','match','merge-decision','merge-match'))
    p.add_argument('--ready',type=pathlib.Path,default=pathlib.Path('work/ready'));p.add_argument('--source16',type=pathlib.Path,default=pathlib.Path('work/source16/work/stage16-plan.json'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/stage19'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage19'));p.add_argument('--pair',choices=PAIRS,default=next(iter(PAIRS)));p.add_argument('--shard',type=int,default=0);p.add_argument('--run-id',default='local');p.add_argument('--smoke',action='store_true');a=p.parse_args()
    if a.mode in ('decision','match'):require(0<=a.shard<(DEC_SHARDS if a.mode=='decision' else MATCH_SHARDS),'shard')
    if a.smoke:require(a.mode in ('decision','match','selftest'),'smoke mode')
    {'prepare':prepare,'selftest':selftest,'decision':decision,'match':match,'merge-decision':merge_decision,'merge-match':merge_match}[a.mode](a)
if __name__=='__main__':main()
