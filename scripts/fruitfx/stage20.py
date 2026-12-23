#!/usr/bin/env python3
"""SLS-P15, exact incremental ordinary positions, and constrained mental tactical verification."""
import argparse, collections, hashlib, math, pathlib, random, re, shutil, statistics, subprocess, time
from contextlib import ExitStack
import chess, chess.engine
from build import digest
from engine import Fruit
from evaluate import read,write
from stage17 import source as frozen_source,patch,CXX
from stage18 import tournament_stats, HASHES
from stage19 import PLAN18_SHA, BUILD18_SHA, REF18_SHA
from stage15 import replay,measures,paired_estimate,BANDS
from stage10 import rank_value
from stage19 import Compact
from sls20_ledger import Ledger,score,pst,exceptional_draw, MATERIAL_SL,sign,relrank,threat

SEED=28441;CAP=320;SHARDS=24;MATCH_SHARDS=12
OLD_SHA=HASHES['patterns__pst_q'];SEARCH19_SHA='4eb5b410f1e07d27a657429253d8f9ce389a45522127a8301af0dca75182509c'
MODELS=('sls','p15')
MENTAL=('static3','verify3','dual6')
ARMS=('sls_250ms','p15_250ms','p15_native2','guard4_p15',*MENTAL)
PAIRS={
 'p15_sls_100ms':('p15_100ms','sls_100ms','native'),
 'p15_sls_250ms':('p15_250ms','sls_250ms','native'),
 'verify3_static3':('verify3','static3','mental'),
 'dual6_verify3':('dual6','verify3','mental'),
 'dual6_guard4':('dual6','guard4_p15','mental'),
 'dual6_native2':('dual6','p15_native2','mental')
}
PENALTIES=('DoubledOpening','IsolatedOpening','IsolatedOpeningOpen','BackwardOpening','BackwardOpeningOpen')
MATE=100000
def check(x,msg):
    if not x:raise ValueError(msg)
def hk(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def mean(xs):return statistics.mean(xs) if xs else None
def q90(xs):return sorted(xs)[math.ceil(.9*len(xs))-1] if xs else None
def binary(a,k):return a.ready/'bin'/k
def validate_sources(a):
    for f,h in [(a.previous/'plan.json',PLAN18_SHA),(a.previous/'builds.json',BUILD18_SHA),(a.previous/'reference.json',REF18_SHA),(a.previous/'search-plan.json',SEARCH19_SHA),(a.previous/'bin/patterns__pst_q',OLD_SHA)]:
        check(digest(f)==h,'prior checksum '+str(f))
def prepare(a):
    validate_sources(a);src,meta=frozen_source(a.base);a.ready.mkdir(parents=True,exist_ok=True);(a.ready/'bin').mkdir(exist_ok=True)
    model18=read(a.previous/'builds.json')['models']['patterns__pst_q']
    e,p=patch((src/'eval.cpp').read_text(encoding='latin-1'),(src/'pst.cpp').read_text(encoding='latin-1'),['patterns','pst_q'])
    work=a.ready.parent/'compile20'
    if work.exists():shutil.rmtree(work)
    shutil.copytree(src,work)
    (work/'eval.cpp').write_text(e,encoding='latin-1');(work/'pst.cpp').write_text(p,encoding='latin-1')
    check(digest(work/'eval.cpp')==model18['evalSHA256'] and digest(work/'pst.cpp')==model18['pstSHA256'],'SLS source patches')
    f=work/'pawn.cpp';original=f.read_text(encoding='latin-1');s=original
    for n in PENALTIES:
        s,nsub=re.subn(r'(static const int '+n+r'\s*=\s*)\d+(;)',r'\g<1>15\2',s)
        check(nsub==1,'pawn parameter '+n)
    f.write_text(s,encoding='latin-1')
    # Only these three source files differ from Single Local, and pawn.cpp differs
    # from SLS only at the penalty constants above.
    for f in work.glob('*.o'):f.unlink()
    for f in (work/'fruit',work/'.depend'):f.unlink(missing_ok=True)
    subprocess.run(['make',f'-j{a.jobs}',CXX],cwd=work,check=True,stdout=subprocess.DEVNULL)
    shutil.copy2(work/'fruit',binary(a,'p15'));shutil.copy2(a.previous/'bin/patterns__pst_q',binary(a,'sls'))
    for k in MODELS:binary(a,k).chmod(0o755)
    shutil.copy2(a.previous/'reference.json',a.ready/'reference.json')
    for f in ('eval.cpp','pst.cpp','pawn.cpp'):shutil.copy2(work/f,a.ready/f)
    manifest={'schema':'sls20-build-v1','models':{k:digest(binary(a,k)) for k in MODELS},'sourceSHA256':{f.name:digest(f) for f in work.iterdir() if f.suffix in ('.cpp','.h')},'baseSourceSHA256':meta['sourceSha256'],'compiler':subprocess.check_output(['g++','--version'],text=True).splitlines()[0]}
    write(a.ready/'build.json',manifest)
    p18=read(a.previous/'plan.json');p19=read(a.previous/'search-plan.json')
    native=sorted(p18['openings'],key=lambda x:hk('native:'+x['id']))[:240];mental=p19['openings']
    check(len(native)==240 and len(mental)==120,'opening counts')
    # Native ablation is paired at both clocks, mental arms use the phase19 panel.
    plan={'schema':'sls20-plan-v1','seed':SEED,'sourcePlan18SHA256':PLAN18_SHA,'sourcePlan19SHA256':SEARCH19_SHA,'referenceSHA256':REF18_SHA,'cap':CAP,'shards':SHARDS,'matchShards':MATCH_SHARDS,'pairs':{k:list(v) for k,v in PAIRS.items()},'arms':list(ARMS),'nativeOpenings':native,'mentalOpenings':mental}
    write(a.ready/'plan.json',plan)
    constants(a)
    print('PLAN',len(native),len(mental),'openings',len(read(a.ready/'reference.json')),'test positions',manifest['models'],flush=True)
def setup(a):
    p=read(a.ready/'plan.json');m=read(a.ready/'build.json')
    check(p['schema']=='sls20-plan-v1' and p['arms']==list(ARMS) and p['pairs']=={k:list(v) for k,v in PAIRS.items()} and len(p['nativeOpenings'])==240 and len(p['mentalOpenings'])==120 and p['cap']==CAP,'plan')
    check(m['models']['sls']==OLD_SHA and {k:digest(binary(a,k)) for k in MODELS}==m['models'] and digest(a.ready/'reference.json')==REF18_SHA,'artifact hashes')
    cfg={'runId':a.run_id,'planSHA256':digest(a.ready/'plan.json'),'buildSHA256':digest(a.ready/'build.json'),'constantsSHA256':digest(a.ready/'constants.json'),'codeSHA256':digest(pathlib.Path(__file__)),'ledgerSHA256':digest(pathlib.Path(__file__).with_name('sls20_ledger.py')),'smoke':a.smoke}
    return p,cfg
def assert_ablation(t,s):
    check(t['draw']==s['draw'],'P15 draw changed')
    check(set(t['terms'])==set(s['terms']),'P15 trace coverage')
    for k in t['terms']:
        if k!='pawns':check(t['terms'][k]==s['terms'][k],'P15 changed '+k)

def constants(a):
    b=chess.Board();first={};errors=[];c=collections.Counter()
    with Fruit(binary(a,'sls')) as old,Fruit(binary(a,'p15')) as new:
        root=Ledger(b)
        for m in list(b.legal_moves):
            san=b.san(m);b.push(m)
            t=new.static(b);s=old.static(b);assert_ablation(t,s);initial=root.update(b,c);initial.verify(t)
            check(t['cp']==s['cp'],'P15 changed an initial move')
            first[m.uci()]={'san':san,'cp':t['cp'],'terms':{k:v[0] for k,v in t['terms'].items()}}
            b.pop()
        check(len(first)==20,'opening 20 moves')
        for u,v in sorted(first.items()):
            b.push_uci(u);parent=root.update(b,c)
            for m in list(b.legal_moves):
                mirror=chess.Move(chess.square_mirror(m.from_square),chess.square_mirror(m.to_square),promotion=m.promotion).uci()
                check(mirror in first,'first reply not mirrored initial');b.push(m)
                t=new.static(b);node=parent.update(b,c);node.verify(t)
                delta=score(node,b,new,c);check(delta==t['cp'],'incremental first two moves')
                naive=v['cp']-first[mirror]['cp'];errors.append({'white':u,'black':m.uci(),'actual':delta,'naive':naive,'error':naive-delta})
                b.pop()
            b.pop()
    write(a.ready/'constants.json',{'schema':'sls20-constants-v1','firstMoves':first,'replyPairs':errors,'summary':{'pairs':len(errors),'exactNaive':sum(r['error']==0 for r in errors),'maeNaiveCp':mean([abs(r['error']) for r in errors]),'worstNaiveCp':max(abs(r['error']) for r in errors),'incrementalMismatches':0,'cost':dict(c)}})
    print('CONSTANTS',len(first),len(errors),'two-ply offsets',flush=True)

def value(p):return MATERIAL_SL[p.piece_type] if p else 0
def victim(b,m):
    if b.is_en_passant(m):return chess.Piece(chess.PAWN,not b.turn)
    return b.piece_at(m.to_square)
def cheapest(b,ss):return min((10000 if b.piece_type_at(s)==chess.KING else MATERIAL_SL[b.piece_type_at(s)] for s in ss),default=10000)
def danger(b,s,p,exclude=None):
    # Geometry before the move, not a SEE score or an assertion of legal attacks.
    attackers=b.attackers(not p.color,s);defenders=b.attackers(p.color,s)
    if exclude is not None:defenders.discard(exclude)
    if p.piece_type==chess.KING or not attackers:return 0
    return value(p) if not defenders else max(0,value(p)-cheapest(b,attackers))

def blockers(b):
    # Moving a sole friendly blocker on a line to the opposing king can uncover check.
    side=b.turn;k=b.king(not side);out=set()
    for t in (chess.BISHOP,chess.ROOK,chess.QUEEN):
        for s in b.pieces(t,side):
            df=abs(chess.square_file(s)-chess.square_file(k));dr=abs(chess.square_rank(s)-chess.square_rank(k))
            if (t in (chess.BISHOP,chess.QUEEN) and df==dr) or (t in (chess.ROOK,chess.QUEEN) and (df==0 or dr==0)):
                bb=chess.SquareSet(chess.between(s,k)&b.occupied)
                if len(bb)==1:
                    x=next(iter(bb))
                    if b.color_at(x)==side:out.add(x)
    return out
def possible_check(b,m,uncover):
    if m.from_square in uncover or b.is_castling(m) or b.is_en_passant(m):return True
    t=m.promotion or b.piece_type_at(m.from_square);k=b.king(not b.turn);s=m.to_square
    if t==chess.KNIGHT:return bool(chess.BB_KNIGHT_ATTACKS[s]&chess.BB_SQUARES[k])
    if t==chess.PAWN:return bool(chess.BB_PAWN_ATTACKS[b.turn][s]&chess.BB_SQUARES[k])
    df=abs(chess.square_file(s)-chess.square_file(k));dr=abs(chess.square_rank(s)-chess.square_rank(k))
    line=(t in (chess.BISHOP,chess.QUEEN) and df==dr) or (t in (chess.ROOK,chess.QUEEN) and (df==0 or dr==0))
    return bool(line and not (chess.between(s,k)&(b.occupied&~chess.BB_SQUARES[m.from_square])))

def visual(b,c,moves=None):
    """Cheap visual classes; no full SLS evaluation of unselected moves.
    Count every legal move inspected and every actual check/mate probe.
    """
    moves=list(b.legal_moves if moves is None else moves)
    c['scans']+=1;c['movesInspected']+=len(moves);out=[];side=b.turn;uncover=blockers(b);risks={}
    for m in moves:
        p=b.piece_at(m.from_square);v=victim(b,m);t=m.promotion or p.piece_type
        if m.from_square not in risks:
            c['sourceRiskChecks']+=1;risks[m.from_square]=danger(b,m.from_square,p)
        d=danger(b,m.to_square,chess.Piece(t,side),m.from_square);c['destinationRiskChecks']+=1
        gain=value(v)+(MATERIAL_SL[t]-85 if m.promotion else 0);tactical_gain=gain-d
        q=gain-d+risks[m.from_square]+sign(side)*(pst(chess.Piece(t,side),m.to_square)-pst(p,m.from_square))
        f=chess.square_file(m.to_square);r=relrank(m.from_square,side);to=relrank(m.to_square,side)
        if p.piece_type==chess.PAWN and f in (3,4) and to in (3,4,5):q+=20
        if p.piece_type in (chess.KNIGHT,chess.BISHOP) and r==1 and to>1:q+=20
        if b.is_castling(m):q+=45
        if p.piece_type==chess.QUEEN and r==1 and len(b.pieces(chess.PAWN,side))>=6:q-=10
        if t==chess.ROOK and not (int(b.pieces(chess.PAWN,side))&chess.BB_FILES[f]):q+=10
        ch=mate=False
        if possible_check(b,m,uncover):
            c['checkProbes']+=1;ch=b.gives_check(m)
            if ch:
                c['mateProbes']+=1;b.push(m)
                try:mate=b.is_checkmate()
                finally:b.pop()
        q+=25*ch
        out.append({'move':m,'q':1000000 if mate else q,'forcing':bool(ch or v or m.promotion),'gain':tactical_gain,'capture':v is not None,'check':ch,'mate':mate,'rescue':risks[m.from_square]>d})
    return sorted(out,key=lambda x:(-x['q'],x['move'].uci()))
def shortlist(rank,n):
    if not rank:return []
    if rank[0]['mate']:return [rank[0]]
    out=[rank[0]]
    # Preserve one forcing and one quiet alternative when possible.
    for pred in (lambda x:x['forcing'],lambda x:not x['forcing'],lambda x:x['rescue']):
        if len(out)>=n:break
        if not any(pred(x) for x in out):
            z=next((x for x in rank if x not in out and pred(x)),None)
            if z is not None:out.append(z)
    for z in rank:
        if len(out)>=n:break
        if z not in out:out.append(z)
    return out

def terminal(b,ply):
    z=b.outcome(claim_draw=False)
    return None if z is None else 0 if z.winner is None else sign(z.winner)*(MATE-ply)
def exchange_tail(b,pv,c):
    # Actual legal single-line exchange/evasion, no engine SEE or hidden search.
    while len(pv)<6 and terminal(b,len(pv)) is None:
        if b.is_check():
            ranked=visual(b,c);z=ranked[0];c['forcedEvasions']+=1
        else:
            caps=list(b.generate_legal_captures())
            # Include non-capture promotions (potentially forcing).
            if any(relrank(s,b.turn)==7 for s in b.pieces(chess.PAWN,b.turn)):
                caps+= [m for m in b.legal_moves if m.promotion and not b.is_capture(m)]
            if not caps:break
            ranked=visual(b,c,caps)
            good=[x for x in ranked if x['mate'] or x['move'].promotion or x['gain']>0 or (x['capture'] and x['gain']==0 and x['move'].to_square==pv[-1].to_square and b.is_capture(x['move']))]
            if not good:break
            z=good[0];c['exchangeContinuations']+=1
        b.push(z['move']);pv.append(z['move'])
    c['maxPly']=max(c['maxPly'],len(pv))

class Mental:
    def __init__(self,b,model,e,book,previous=None):
        self.e=e;self.c=collections.Counter();self.model=model;self.book=book;self.side=b.turn
        self.root=Ledger(b,self.c) if previous is None else previous.update(b,self.c)
        if previous is not None:self.c['rootReuse']+=1
        self.start=b.fen()==chess.STARTING_FEN and not b.move_stack
    def evaluate(self,b,pv):
        c=self.c;c['leafScores']+=1;c['maxPly']=max(c['maxPly'],len(pv))
        check(c['maxPly']<=6,'horizon');v=terminal(b,len(pv))
        if v is not None:c['terminal']+=1;return v
        if self.start and len(pv)==1:
            c['openingConstantHits']+=1;return self.book[pv[0].uci()]['cp']
        node=self.root.update(b,c)
        return score(node,b,self.e,c)
    def run(self,b):
        c=self.c;side=self.side
        if self.start:
            moves=sorted(self.book,key=lambda u:(-self.book[u]['cp'],u))[:3];roots=[chess.Move.from_uci(u) for u in moves];c['constantRootSelections']+=1
        else:
            roots=[x['move'] for x in shortlist(visual(b,c),3)]
        check(roots and len(roots)<=3,'root candidates')
        c['rootCandidates']=len(roots);ranked=[];lines={}
        for m in roots:
            b.push(m)
            try:
                if self.model=='static3' or terminal(b,1) is not None:
                    v=self.evaluate(b,[m]);lines[m.uci()]=[{'pv':[m.uci()],'score':v}]
                else:
                    rr=shortlist(visual(b,c),1 if self.model=='verify3' else 2)
                    c['replyCandidates']+=len(rr);vals=[];lines[m.uci()]=[]
                    for x in rr:
                        pv=[m,x['move']];b.push(x['move'])
                        try:
                            exchange_tail(b,pv,c);v2=self.evaluate(b,pv);vals.append(v2);lines[m.uci()].append({'pv':[p.uci() for p in pv],'score':v2})
                        finally:
                            for _ in range(len(pv)-1):b.pop()
                    v=min(vals) if side else max(vals)
                ranked.append((m,v))
            finally:b.pop()
        ranked.sort(key=lambda x:(-sign(side)*x[1],x[0].uci()))
        limit=6 if self.model=='dual6' else 3
        check(c['leafScores']<=limit and c['maxPly']<=6,'leaf budget')
        return ranked[0][0].uci(),{'candidates':[m.uci() for m in roots],'lines':lines,'chosenValue':ranked[0][1]},dict(c)

def native(stack,p):
    e=stack.enter_context(chess.engine.SimpleEngine.popen_uci(str(p.resolve()),timeout=120))
    e.configure({k:v for k,v in {'Hash':64,'Threads':1,'OwnBook':False}.items() if k in e.options})
    return e
def model_for(k):return 'sls' if k.startswith('sls_') else 'p15'
def pick(a,k,b,e,nat,book,state=None,token=None):
    start=time.perf_counter();info={}
    if k in MENTAL:
        m=Mental(b,k,e,book,state.get(k) if state is not None else None)
        u,info,c=m.run(b)
        if state is not None:state[k]=m.root
    elif k=='guard4_p15':
        u,info,c=Compact(e,b,'guard4').run(b)
    else:
        limit=chess.engine.Limit(depth=2) if k=='p15_native2' else chess.engine.Limit(time=.01 if a.smoke else int(k.split('_')[1][:-2])/1000)
        r=nat[k if k in nat else model_for(k)].play(b,limit,game=object() if token is None else token,info=chess.engine.INFO_BASIC)
        u=r.move.uci();c={q:r.info.get(q,0) for q in ('nodes','depth')}
    check(chess.Move.from_uci(u) in b.legal_moves,'illegal move '+k);c['seconds']=time.perf_counter()-start
    return u,info,c

def audit(b,old,new,allmoves=True):
    c=collections.Counter();root=Ledger(b);t=new.static(b);s=old.static(b)
    if t['cp'] is not None:root.verify(t);assert_ablation(t,s);c['rootAudited']+=1;c['rootP15DeltaCp']=t['cp']-s['cp'];c['rootP15AbsDeltaCp']=abs(t['cp']-s['cp'])
    moves=list(b.legal_moves)
    if not allmoves:moves=moves[:3]
    for m in moves:
        b.push(m)
        try:
            node=root.update(b,c);fresh=Ledger(b)
            check(node.terms()==fresh.terms() and node.pawns==fresh.pawns and node.acts==fresh.acts,'incremental local mismatch')
            c['successors']+=1
            t=new.static(b)
            if t['cp'] is None:c['skippedCheck']+=1;continue
            node.verify(t)
            if not node.has_passers() and not exceptional_draw(b):c['ordinaryVerified']+=1
            else:c['exceptionVerified']+=1
        finally:b.pop()
    return dict(c)

def selftest(a):
    p,cfg=setup(a);book=read(a.ready/'constants.json')['firstMoves']
    positions=[chess.Board(),chess.Board('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1'),chess.Board('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1'),chess.Board('4k2r/P7/8/8/8/8/8/R3K2R w KQk - 0 1'),chess.Board('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1')]
    with Fruit(binary(a,'sls')) as old,Fruit(binary(a,'p15')) as new:
        for b in positions:
            before=b.fen();check(b.is_valid() and not b.is_game_over(),'fixture')
            c=audit(b,old,new)
            # Prove that the geometric preselector does not miss any direct or
            # discovered check in fixtures. Also throughout the audited test roots.
            unc=blockers(b)
            check(all(not b.gives_check(m) or possible_check(b,m,unc) for m in b.legal_moves),'check prefilter')
            for k in MENTAL:
                u,i,c2=pick(a,k,b,new,None,book)
                check(b.fen()==before and not b.move_stack,'board mutation')
                if b==positions[1]:
                    b.push_uci(u);check(b.is_checkmate(),'mate in one');b.pop()
                for lines in i['lines'].values():
                    for z in lines:
                        bb=b.copy()
                        for u2 in z['pv']:bb.push_uci(u2)
                print('TEST',k,b.fen(),u,c2['leafScores'],c2['maxPly'],flush=True)
            print('AUDIT',c['successors'],flush=True)

def decision(a):
    p,cfg=setup(a);book=read(a.ready/'constants.json')['firstMoves'];refs=read(a.ready/'reference.json')[a.shard::SHARDS]
    if a.smoke:refs=refs[:1]
    f=a.out/f'decision-{a.shard}.json';rows=[]
    if f.exists():
        d=read(f);check(d['config']==cfg,'checkpoint');rows=d['rows']
    done={r['id'] for r in rows};check(len(done)==len(rows) and done<={r['spec']['id'] for r in refs},'checkpoint ids')
    with ExitStack() as stack:
        engines={k:stack.enter_context(Fruit(binary(a,k),timeout=60)) for k in MODELS}
        nat={k:native(stack,binary(a,k)) for k in MODELS}
        for ref in refs:
            s=ref['spec']
            if s['id'] in done:continue
            b=replay(s);ar=audit(b,engines['sls'],engines['p15']);unc=blockers(b)
            check(all(not b.gives_check(m) or possible_check(b,m,unc) for m in b.legal_moves),'check probe coverage at root')
            picks={};info={};cost={}
            for k in sorted(ARMS,key=lambda k:hk(s['id']+k)):
                picks[k],info[k],cost[k]=pick(a,k,b,engines[model_for(k)],nat,book)
            rows.append({'id':s['id'],'picks':picks,'info':info,'cost':cost,'audit':ar})
            write(f,{'config':cfg,'rows':rows});print('POSITION',s['id'],ar['successors'],{k:cost[k]['leafScores'] for k in MENTAL},flush=True)

def panel(rows):
    out={}
    for k in ('human',*ARMS):
        v=[r['metrics'][k] for r in rows];cp=[x['cp'] for x in v if x['cp'] is not None]
        x={'n':len(v),'meanWdlLoss':mean([q['loss'] for q in v]),'meanCpLoss':mean(cp),'cpN':len(cp),'medianCpLoss':statistics.median(cp) if cp else None,'top1':mean([q['top1'] for q in v]),'lossOver100':mean([q>100 for q in cp]),'matesMissed':sum(q['mateMissed'] for q in v)}
        if k!='human':
            cs=[r['cost'][k] for r in rows];keys=sorted({q for d in cs for q in d})
            x['cost']={q:{'mean':mean(vals),'median':statistics.median(vals),'p90':q90(vals),'max':max(vals)} for q in keys if (vals:=[z.get(q,0) for z in cs])}
            if k in MENTAL:
                retained=[r for r in rows if any(rank_value(r['reference'][u])==r['bestRank'] for u in r['info'][k]['candidates'])]
                x['bestRootRetained']=len(retained)/len(rows) if rows else None
                x['meanWdlLossWhenBestRetained']=mean([r['metrics'][k]['loss'] for r in retained])
                retained_ids={r['id'] for r in retained}
                x['meanWdlLossWhenBestMissed']=mean([r['metrics'][k]['loss'] for r in rows if r['id'] not in retained_ids])
        out[k]=x
    return {'positions':len(rows),'models':out}
def merge_decision(a):
    p,cfg=setup(a);refs=read(a.ready/'reference.json');rows=[];aud=collections.Counter()
    for sh in range(SHARDS):
        f=read(a.out/f'decision-{sh}.json');check(f['config']==cfg,'provenance')
        rr={r['spec']['id']:r for r in refs[sh::SHARDS]};check(len(f['rows'])==len(rr) and {r['id'] for r in f['rows']}==set(rr),'coverage')
        for x in f['rows']:
            r={**rr[x['id']],**x};b=replay(r['spec'])
            check(set(r['picks'])==set(ARMS) and all(chess.Move.from_uci(u) in b.legal_moves for u in r['picks'].values()),'legal')
            for k in MENTAL:
                check(r['cost'][k]['leafScores']<=(6 if k=='dual6' else 3) and r['cost'][k]['maxPly']<=6 and len(r['info'][k]['candidates'])<=3,'budget')
                for lines in r['info'][k]['lines'].values():
                    for z in lines:
                        bb=b.copy();check(len(z['pv'])<=6,'pv length')
                        for u in z['pv']:bb.push_uci(u)
            r['metrics']=measures(r);r['bestRank']=max(rank_value(q) for q in r['reference'].values())
            ranks=sorted((rank_value(q) for q in r['reference'].values()),reverse=True)
            r['critical']=len(ranks)>1 and ranks[0]-ranks[1]>=100
            check(r['audit']['successors']==b.legal_moves.count(),'audit coverage');aud.update(r['audit']);rows.append(r)
    check(len(rows)==1191 and aud['successors']==aud['ordinaryVerified']+aud['exceptionVerified']+aud['skippedCheck'],'audit completeness')
    groups={band:[r for r in rows if r['spec']['band']==band] for band in BANDS}
    panels={'all':panel(rows),**{ph:panel([r for r in rows if r['spec']['phase']==ph]) for ph in ('opening','middle','end')},'critical':panel([r for r in rows if r['critical']]),'other':panel([r for r in rows if not r['critical']])}
    contrasts={}
    for left,right in [('p15_250ms','sls_250ms'),('verify3','static3'),('dual6','verify3'),('dual6','guard4_p15'),('dual6','p15_native2')]:
        by=collections.defaultdict(list)
        for r in rows:by[r['spec']['player']['id']].append(r['metrics'][left]['loss']-r['metrics'][right]['loss'])
        vals=[mean(v) for v in by.values()];rng=random.Random(SEED);boots=sorted(mean(rng.choices(vals,k=len(vals))) for _ in range(2000))
        contrasts[left+'_vs_'+right]={'mean':mean(vals),'ci95':[boots[49],boots[1949]],'players':len(vals)}
    write(a.publish/'decision.json',{'schema':'sls20-decision-v1','config':cfg,'panels':panels,'audit':dict(aud),'pairedDeltaWdl':contrasts,'equivalence':{k:paired_estimate(groups,k) for k in ARMS},'constants':read(a.ready/'constants.json'),'warning':'Panel test previo reutilizado, crítico = brecha de referencia >=100 cp o escala mate entre primera y segunda. Evaluación incremental exacta en posiciones sin jaque, con fallback completo explícito para pasados/finales especiales; en jaque se registra sustituto material. Proxies de carga, no prueba de 60 segundos humanos. La selección visual aún inspecciona jugadas, se mide. Equivalencia FIDE descriptiva, no Elo competitivo.'})
    write(a.out/'decision-raw.json',{'config':cfg,'rows':rows})
def opening(o):
    b=chess.Board()
    for u in o['moves']:b.push_uci(u)
    check(b.fen()==o['fen'] and not b.is_game_over(claim_draw=True),'opening replay')
    return b
def match(a):
    p,cfg=setup(a);pair=PAIRS[a.pair];book=read(a.ready/'constants.json')['firstMoves'];ops=p[pair[2]+'Openings'][a.shard::MATCH_SHARDS];cap=CAP
    if a.smoke:ops=ops[:1];cap=8
    f=a.out/f'match-{a.pair}-{a.shard}.json';rows=[]
    if f.exists():
        d=read(f);check(d['config']==cfg and d['pair']==list(pair),'checkpoint');rows=d['games']
    expected={(o['id'],w) for o in ops for w in (True,False)};done={(r['opening'],r['aWhite']) for r in rows}
    check(len(done)==len(rows) and done<=expected,'checkpoint coverage')
    with ExitStack() as stack:
        eng=stack.enter_context(Fruit(binary(a,'p15'),timeout=60)) if pair[2]=='mental' else None
        nat={k:native(stack,binary(a,model_for(k))) for k in pair[:2] if k not in MENTAL and k!='guard4_p15'}
        for i,o in enumerate(ops):
            for w in ((True,False) if (i+a.shard)%2==0 else (False,True)):
                if (o['id'],w) in done:continue
                b=opening(o);cost={k:collections.Counter() for k in pair[:2]};state={};token=object()
                for _ in range(cap):
                    if b.outcome(claim_draw=True):break
                    k=pair[0] if b.turn==w else pair[1]
                    u,_,c=pick(a,k,b,eng,nat,book,state,token);z=cost[k]
                    z.update({q:v for q,v in c.items() if q not in ('maxPly','depth')});z['turns']+=1
                    if 'maxPly' in c:z['maxPly']=max(z['maxPly'],c['maxPly'])
                    if 'depth' in c:z['depthSum']+=c['depth']
                    b.push_uci(u)
                t=b.outcome(claim_draw=True);s=None if t is None else .5 if t.winner is None else float(t.winner==w)
                rows.append({'opening':o['id'],'family':o['family'],'aWhite':w,'score':s,'termination':t.termination.name if t else 'ply-cap','fen':b.fen(),'moves':[m.uci() for m in b.move_stack],'cost':{k:dict(v) for k,v in cost.items()}})
                write(f,{'config':cfg,'pair':list(pair),'games':rows});print('MATCH',a.pair,o['id'],w,s,flush=True)
def merge_match(a):
    p,cfg=setup(a);raw={};out={};pool={}
    for pair_id,pair in PAIRS.items():
        rows=[];ops={o['id']:o for o in p[pair[2]+'Openings']}
        for sh in range(MATCH_SHARDS):
            f=read(a.out/f'match-{pair_id}-{sh}.json');check(f['config']==cfg and f['pair']==list(pair),'provenance')
            exp={(o['id'],w) for o in p[pair[2]+'Openings'][sh::MATCH_SHARDS] for w in (True,False)}
            check(len(f['games'])==len(exp) and {(r['opening'],r['aWhite']) for r in f['games']}==exp,'match coverage')
            for r in f['games']:
                o=ops[r['opening']];prefix=o['moves'];b=chess.Board();check(r['family']==o['family'] and r['moves'][:len(prefix)]==prefix,'opening')
                for u in r['moves']:b.push_uci(u)
                t=b.outcome(claim_draw=True);s=None if t is None else .5 if t.winner is None else float(t.winner==r['aWhite']);n=len(r['moves'])-len(prefix)
                check(b.fen()==r['fen'] and s==r['score'] and r['termination']==(t.termination.name if t else 'ply-cap') and (t is not None or n==CAP) and n<=CAP,'replay')
                check(sum(z['turns'] for z in r['cost'].values())==n,'turn count')
                for k in pair[:2]:
                    if k in MENTAL:
                        z=r['cost'][k];check(z.get('maxPly',0)<=6 and z.get('leafScores',0)<=z['turns']*(6 if k=='dual6' else 3),'match budget')
            rows+=f['games']
        raw[pair_id]=rows
        if pair[2]=='native':pool[pair_id]=rows
        cost={}
        for k in pair[:2]:
            z=collections.Counter()
            for r in rows:z.update({q:v for q,v in r['cost'][k].items() if q!='maxPly'})
            cost[k]={'perMove':{q:v/z['turns'] for q,v in z.items() if q!='turns'} if z['turns'] else {},'totals':dict(z),'maxPly':max(r['cost'][k].get('maxPly',0) for r in rows)}
        out[pair_id]={'pair':list(pair[:2]),**tournament_stats(rows,2 if pair[2]=='native' else 4),'cost':cost}
    pooled=tournament_stats(sum(pool.values(),[]),1)
    write(a.publish/'tournament.json',{'schema':'sls20-tournament-v1','config':cfg,'primary':'P15 vs SLS pooled native time','games':sum(len(v) for v in raw.values()),'p15Pooled':pooled,'results':out,'warning':'P15 aislado cambio de pesos probado con búsqueda nativa, margen -10 Elo. Torneo mental exploratorio, mismas aperturas de fases previas, sin adjudicación y con agrupación por familia. Motor nativo puede extender profundidad, no prueba humana de un minuto. Las actualizaciones raíz se reutilizan tras el turno rival.'})
    write(a.out/'tournament-raw.json',{'config':cfg,'plan':p,'results':raw})
def main():
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('prepare','selftest','decision','match','merge-decision','merge-match'))
    p.add_argument('--previous',type=pathlib.Path,default=pathlib.Path('work/previous'));p.add_argument('--base',type=pathlib.Path,default=pathlib.Path('work/base'));p.add_argument('--ready',type=pathlib.Path,default=pathlib.Path('work/ready'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/stage20'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage20'));p.add_argument('--run-id',default='local');p.add_argument('--smoke',action='store_true');p.add_argument('--shard',type=int,default=0);p.add_argument('--pair',choices=PAIRS,default=next(iter(PAIRS)));p.add_argument('--jobs',type=int,default=4);a=p.parse_args()
    if a.mode in ('match','decision'):check(0<=a.shard<(MATCH_SHARDS if a.mode=='match' else SHARDS),'shard')
    {'prepare':prepare,'selftest':selftest,'decision':decision,'match':match,'merge-decision':merge_decision,'merge-match':merge_match}[a.mode](a)
if __name__=='__main__':main()
