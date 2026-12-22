#!/usr/bin/env python3
"""FIDE-anchored paired decision-quality pilot; not a FIDE tournament rating."""
import argparse, collections, hashlib, io, json, math, pathlib, random, re, statistics, time, unicodedata, zipfile
from contextlib import ExitStack
import chess, chess.engine, chess.pgn
from build import digest
from engine import Fruit
from stage10 import HASHES, SF_SHA, key, phase, ref, reference_valid, rank_value
from stage12 import Search, LEVELS
from stage14 import Strict4

SEED=28436
SHARDS=24
DEPTH=12
BANDS=tuple(range(1400,2801,200))
SPLITS=('train','test')
MODELS=('original','fx3','single_local')
ARMS=tuple(f'{m}_{p}' for m in MODELS for p in ('static1','100ms'))+('single_local_native4','single_local_native6','sl_prefilter2','sl_prefilter4','sl_prefilter6','sf_depth4','sf_depth6')
SOURCE={
 'open':'https://theweekinchess.com/assets/files/pgn/olym24.pgn',
 'women':'https://theweekinchess.com/assets/files/pgn/olymw24.pgn',
 'fide':'https://ratings.fide.com/download/standard_sep24frl.zip',
}
SOURCE_SHA={
 'fide':'02fddf4aa7edfb9ce12dabb6611391e5e875606733fcdbf57b4e402937c52d8d',
 'open':'923bdc9dba9c19fc5b7ef124c9aa4e112aedf886bbb62f29d4fbb96ebba348a4',
 'women':'be1e263582ecba6fcba46ee9f9b5d01da7e0c111dce56adca8ce4492fbf009e3',
}
def hk(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def mean(x):return statistics.mean(x) if x else None
def read(p):return json.loads(p.read_text())
def write(p,d):
    p.parent.mkdir(parents=True,exist_ok=True)
    t=p.with_suffix('.tmp')
    t.write_text(json.dumps(d,ensure_ascii=False,sort_keys=True,allow_nan=False))
    t.replace(p)
def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKD',s.casefold()) if c.isalnum())
def parse_list(data):
    """Official standard FRL fixed-width file; locate name/fed/RTG columns by header."""
    s=data.decode('utf-8-sig',errors='replace')
    # Latin-1 older lists are common.
    if '\ufffd' in s[:100000]:s=data.decode('latin-1')
    lines=s.splitlines()
    h=lines[0].lower()
    name=h.index('name');fed=h.index('fed',name)
    rt=re.search(r'\b(?:rtg|rtng|rating|srtng|std|sep24)\b',h[fed:])
    if not rt:raise ValueError(f'Unrecognized FIDE columns: {lines[0]!r}')
    start=fed+rt.start()
    idmap={};names=collections.defaultdict(list)
    for line in lines[1:]:
        fid=line[:name].strip();n=line[name:fed].strip();rating=line[start:start+4].strip()
        if not fid.isdigit() or not rating.isdigit() or not 1000<=int(rating)<=3000 or not n:continue
        r={'id':fid,'name':n,'rating':int(rating),'fed':line[fed:fed+3].strip()}
        idmap[fid]=r;names[norm(n)].append(r)
    if len(idmap)<100000:raise ValueError(f'FIDE list unexpectedly short: {len(idmap)}')
    return idmap,names
def match(h,side,idmap,names):
    n=h.get(side,'');elo=h.get(side+'Elo','')
    if not elo.isdigit():return None
    # No nearest-name matching. Exact normalized name and PGN rating must match official list.
    fid=next((h[k] for k in (side+'FideId',side+'FIDEId',side+'FideID',side+'FIDEID') if h.get(k,'').isdigit()),None)
    options=[idmap[fid]] if fid in idmap else names.get(norm(n),[])
    if fid and fid not in idmap:return None
    opt=[r for r in options if r['rating']==int(elo) and norm(r['name'])==norm(n)]
    return opt[0] if len(opt)==1 else None
def band(r):
    if not 1400<=r<2900:return None
    return min(2800,((r+100)//200)*200)
def split(fid):return 'train' if int(hk('player:'+fid)[:8],16)%10<6 else 'test'
def plan(a):
    p=a.inputs
    actual={n:digest(p/f) for n,f in [('open','open.pgn'),('women','women.pgn'),('fide','fide.zip')]}
    if actual!=SOURCE_SHA:raise ValueError(f'Historical source hash mismatch: {actual}')
    with zipfile.ZipFile(p/'fide.zip') as f:
        files=[n for n in f.namelist() if n.lower().endswith('.txt')]
        if len(files)!=1:raise ValueError(f'Unexpected FRL members {files}')
        idmap,names=parse_list(f.read(files[0]))
    seen_games=set();pool=collections.defaultdict(list);counts=collections.Counter()
    for section in ('open','women'):
        raw=(p/(section+'.pgn')).read_bytes()
        try:s=raw.decode('utf-8-sig')
        except UnicodeDecodeError:s=raw.decode('latin-1')
        f=io.StringIO(s)
        while (g:=chess.pgn.read_game(f)) is not None:
            counts['pgnGames']+=1
            h=g.headers;date=h.get('Date','')
            if g.errors or not re.fullmatch(r'2024\.09\.(?:1[1-9]|2[0-2])',date) or h.get('Result') not in ('1-0','0-1','1/2-1/2') or g.board().fen()!=chess.Board().fen():
                counts['invalidDateOrGame']+=1;continue
            players={side:match(h,side,idmap,names) for side in ('White','Black')}
            if not all(players.values()):
                counts['unverifiedPlayerOrRating']+=1;continue
            moves=list(g.mainline_moves())
            if len(moves)<24:counts['shortGame']+=1;continue
            gid=hashlib.sha256(('|'.join([date,players['White']['id'],players['Black']['id'],h.get('Round',''), ' '.join(m.uci() for m in moves)])).encode()).hexdigest()[:24]
            if gid in seen_games:counts['duplicateGame']+=1;continue
            seen_games.add(gid)
            # Both players must belong to the same split: no player or game leaks.
            if split(players['White']['id'])!=split(players['Black']['id']):
                counts['crossSplitGame']+=1;continue
            counts['verifiedGames']+=1
            b=g.board();roots=collections.defaultdict(list)
            for ply,m in enumerate(moves):
                if ply>=16 and b.legal_moves.count()>=2 and not b.is_game_over(claim_draw=False):
                    side='White' if b.turn else 'Black';player=players[side];br=band(player['rating'])
                    if br is not None:
                        roots[side].append({'id':gid+'-'+str(ply),'game':gid,'ply':ply,'fen':b.fen(en_passant='legal'),'phase':phase(b),'side':side,'humanMove':m.uci(),'history':[x.uci() for x in b.move_stack],'player':player,'opponent':players['Black' if b.turn else 'White'],'band':br,'split':split(player['id']),'section':section,'date':date,'round':h.get('Round',''),'event':h.get('Event','')})
                b.push(m)
            for side,items in roots.items():
                player=players[side];pool[split(player['id']),band(player['rating'])].append((gid,player['id'],items))
    used=set();seen=set();nplayer=collections.Counter();output=[];coverage={}
    for sp in SPLITS:
        target=a.games* (6 if sp=='train' else 4)//10
        byband={br:sorted(pool[sp,br],key=lambda x:hk('game:'+x[0]+x[1])) for br in BANDS}
        taken=collections.Counter();phases=collections.Counter()
        # Round-robin bands, prioritize underrepresented focal players.
        while True:
            progress=False
            for br in BANDS:
                if taken[br]>=target:continue
                cands=[x for x in byband[br] if x[0] not in used and nplayer[x[1]]<4 and any(key(r['fen']) not in seen for r in x[2])]
                if not cands:continue
                gid,fid,rs=min(cands,key=lambda x:(nplayer[x[1]],hk(x[0]+x[1])))
                chosen=[]
                for r in sorted(rs,key=lambda r:(phases[br,r['phase']],hk(r['id']))):
                    if key(r['fen']) in seen or any(abs(r['ply']-q['ply'])<8 for q in chosen):continue
                    chosen.append(r);seen.add(key(r['fen']));phases[br,r['phase']]+=1
                    if len(chosen)==2:break
                if not chosen:continue
                output+=chosen;used.add(gid);nplayer[fid]+=1;taken[br]+=1;progress=True
            if not progress:break
        coverage[sp]={str(br):{'candidateGameSides':len(pool[sp,br]),'selectedGames':taken[br],'targetGames':target} for br in BANDS}
    assert len(output)==len({key(r['fen']) for r in output})==len({r['id'] for r in output})
    if len(output)<100 or not all(any(r['split']==s for r in output) for s in SPLITS):raise ValueError(f'Insufficient verified sample: {len(output)}; {counts}; {coverage}')
    assert not {r[k]['id'] for r in output if r['split']=='train' for k in ('player','opponent')}&{r[k]['id'] for r in output if r['split']=='test' for k in ('player','opponent')}
    write(a.plan,{'schema':'matefx-fide-pilot-v1','seed':SEED,'referenceDepth':DEPTH,'source':SOURCE,'inputSHA256':{n:digest(p/f) for n,f in [('open','open.pgn'),('women','women.pgn'),('fide','fide.zip')]},'ratingMonth':'2024-09','ratingMatch':'official FIDE standard exact normalized name + exact PGN rating; optional FIDE ID checked','coverage':coverage,'counts':dict(counts),'arms':list(ARMS),'rows':sorted(output,key=lambda r:hk('shard:'+r['id']))})
    print('PLAN',len(output),'positions',len(used),'games',counts,coverage,flush=True)
def replay(s):
    b=chess.Board()
    for u in s['history']:b.push_uci(u)
    assert len(b.move_stack)==s['ply'] and b.fen(en_passant='legal')==s['fen'] and chess.Move.from_uci(s['humanMove']) in b.legal_moves
    return b
def static1(e,b):
    se=Search(e,b,'static');rank=[]
    for m in sorted(b.legal_moves,key=lambda m:m.uci()):
        b.push(m)
        try:v,_=se.evaluate(b,1)
        finally:b.pop()
        rank.append((v,m.uci()))
    return sorted(rank,key=lambda a:(-a[0],a[1]))[0][1]
def play(e,b,limit):
    m=e.play(b,limit,game=object()).move
    assert m in b.legal_moves
    return m.uci()
def config(a):
    return {'runId':a.run_id,'planSHA256':digest(a.plan),'codeSHA256':digest(pathlib.Path(__file__)),'modelSHA256':{k:HASHES[k] for k in MODELS},'stockfishSHA256':SF_SHA,'referenceDepth':DEPTH,'smoke':a.smoke}
def evaluate(a):
    p=read(a.plan);assert p['schema']=='matefx-fide-pilot-v1' and p['arms']==list(ARMS)
    cfg=config(a)
    for ext,h in SF_SHA.items():assert digest(a.sf.with_suffix('.'+ext))==h
    specs=p['rows'][a.shard::SHARDS]
    if a.smoke:specs=specs[:1]
    with ExitStack() as stack:
        eng={};native={}
        for k in MODELS:
            f=a.builds/k/'src/fruit';assert digest(f)==HASHES[k];f.chmod(0o755)
            eng[k]=stack.enter_context(Fruit(f,timeout=60))
            e=stack.enter_context(chess.engine.SimpleEngine.popen_uci(str(f.resolve()),timeout=120));e.configure({k:v for k,v in {'Hash':64,'OwnBook':False}.items() if k in e.options});native[k]=e
        sf=stack.enter_context(chess.engine.SimpleEngine.popen_uci(['node',str(a.sf.resolve())],timeout=240))
        sf.configure({k:v for k,v in {'Hash':64,'Threads':1,'Skill Level':20,'UCI_LimitStrength':False}.items() if k in sf.options});assert 'Stockfish 18 Lite' in sf.id['name']
        for s in specs:
            path=a.out/(s['id']+'.json')
            if path.exists():
                old=read(path);assert old['config']==cfg and old['spec']==s;continue
            b=replay(s);legal=sorted(m.uci() for m in b.legal_moves);t=time.monotonic()
            reference=ref(sf,b,DEPTH);valid=reference_valid(reference,legal,DEPTH)
            if not valid:reference=ref(sf,b,DEPTH);valid=reference_valid(reference,legal,DEPTH)
            if a.smoke:assert valid
            picks={}
            for k in MODELS:
                picks[k+'_static1']=static1(eng[k],b)
                picks[k+'_100ms']=play(native[k],b,chess.engine.Limit(time=.1))
            for h in (4,6):picks[f'single_local_native{h}']=play(native['single_local'],b,chess.engine.Limit(depth=h))
            ss,cost=Search(eng['single_local'],b,'prefilter').run(b)
            for h in LEVELS:picks[f'sl_prefilter{h}']=ss[str(h)]['move']
            if a.smoke:
                strict,_=Strict4(eng['single_local'],b,'prefilter').run4(b);assert strict==ss['4']
            for h in (4,6):picks[f'sf_depth{h}']=play(sf,b,chess.engine.Limit(depth=h))
            assert set(picks)==set(ARMS) and all(v in legal for v in picks.values())
            write(path,{'config':cfg,'spec':s,'reference':reference,'validReference':valid,'picks':picks,'strictTreeCost':cost,'elapsedSeconds':time.monotonic()-t})
            print('POSITION',s['id'],s['split'],s['band'],'valid',valid,flush=True)
def metric(score,ply):
    # A bounded evaluation-based score proxy. Not a literal human win probability or Regan AE_e.
    if score['mate'] is not None:return float(score['mate']>0)
    return chess.engine.Cp(score['cp']).wdl(model='sf16',ply=ply).expectation()
def measures(r):
    ref=r['reference'];sp=r['spec'];best=max(ref.values(),key=rank_value);best_q=metric(best,sp['ply'])
    out={}
    for arm,u in {'human':sp['humanMove'],**r['picks']}.items():
        got=ref[u];cp=best['cp']-got['cp'] if best['cp'] is not None and got['cp'] is not None else None
        out[arm]={'loss':max(0,best_q-metric(got,sp['ply'])),'cp':cp,'top1':rank_value(got)==rank_value(best),'mateMissed':best['mate'] is not None and best['mate']>0 and not(got['mate'] is not None and got['mate']>0)}
    return out
def iso_decreasing(points):
    blocks=[]
    for x,y,w in points:
        blocks.append([[(x,y,w)],y*w,w])
        while len(blocks)>1 and blocks[-2][1]/blocks[-2][2]<blocks[-1][1]/blocks[-1][2]:
            b=blocks.pop();a=blocks.pop();blocks.append([a[0]+b[0],a[1]+b[1],a[2]+b[2]])
    return [(x,sy/sw) for group,sy,sw in blocks for x,_,_ in group]
def crossing(points):
    if len(points)<3:return {'status':'insufficient_bands','elo':None}
    points=iso_decreasing(points)
    if all(y>0 for _,y in points):return {'status':'above_observed_range','elo':None,'bound':points[-1][0]}
    if all(y<0 for _,y in points):return {'status':'below_observed_range','elo':None,'bound':points[0][0]}
    zeros=[x for x,y in points if abs(y)<1e-12]
    if zeros:
        if len(zeros)>1:return {'status':'flat_zero_interval','elo':None,'bounds':[min(zeros),max(zeros)]}
        return {'status':'interpolated','elo':zeros[0]}
    for (x,y),(x2,y2) in zip(points,points[1:]):
        if y>0>y2:return {'status':'interpolated','elo':x+(x2-x)*y/(y-y2)}
    return {'status':'unresolved','elo':None}
def summarize(rows):
    out={}
    for arm in ('human',)+ARMS:
        vals=[r['metrics'][arm] for r in rows];cp=[v['cp'] for v in vals if v['cp'] is not None]
        out[arm]={'n':len(vals),'meanWdlLoss':mean([v['loss'] for v in vals]),'meanCpLoss':mean(cp),'cpN':len(cp),'top1':mean([v['top1'] for v in vals]),'mateMissed':sum(v['mateMissed'] for v in vals)}
    return out
def paired_estimate(groups,arm):
    clusters={}
    for br,rs in groups.items():
        by=collections.defaultdict(list)
        for r in rs:by[r['spec']['player']['id']].append(r)
        if len(by)>=5 and len(rs)>=10:
            clusters[br]=[(mean([r['spec']['player']['rating'] for r in group]),mean([r['metrics']['human']['loss']-r['metrics'][arm]['loss'] for r in group])) for group in by.values()]
    def pointset(c):return sorted((mean([x for x,y in v]),mean([y for x,y in v]),len(v)) for v in c.values())
    points=pointset(clusters);est=crossing(points)
    rng=random.Random(SEED);boots=collections.Counter();values=[]
    if len(points)>=3:
        for _ in range(1000):
            q=crossing(pointset({br:rng.choices(v,k=len(v)) for br,v in clusters.items()}))
            boots[q['status']]+=1
            if q['elo'] is not None:values.append(q['elo'])
    values.sort()
    est.update({'rawPairedPoints':[{'meanRating':x,'humanMinusEngineLoss':y,'players':w} for x,y,w in points],'bootstrapStatuses':dict(boots),'ci95': [values[25],values[974]] if len(values)==1000 else None,'conditionalCI95': [values[int(.025*len(values))],values[min(len(values)-1,int(.975*len(values)))]] if len(values)>=100 else None,'conditionalCIWarning':'conditional on a finite crossing; not an unconditional confidence interval'})
    return est
def merge(a):
    p=read(a.plan);cfg=config(a);rows=[]
    for s in p['rows']:
        r=read(a.out/(s['id']+'.json'));assert r['spec']==s and r['config']==cfg and not cfg['smoke']
        b=replay(s);legal=sorted(m.uci() for m in b.legal_moves)
        assert r['validReference']==reference_valid(r['reference'],legal,DEPTH) and set(r['picks'])==set(ARMS) and all(v in legal for v in r['picks'].values()) and r['strictTreeCost']['maxPly']<=6
        if r['validReference']:r['metrics']=measures(r)
        rows.append(r)
    out={'schema':'matefx-fide-pilot-assessment-v1','config':cfg,'source':p['source'],'inputs':p['inputSHA256'],'coverage':p['coverage'],'selectionCounts':p['counts'],'plannedPositions':len(rows),'validReference':sum(r['validReference'] for r in rows),'warning':'Elo equivalente de calidad de decisión en Olimpiada 2024; no Elo FIDE oficial, no equivalencia CCRL ni medición humana de uso del método. No reproduce coeficientes de Regan. Sin extrapolación. Datos del mismo evento; validación adicional externa necesaria.','splits':{}}
    for sp in SPLITS:
        total=[r for r in rows if r['spec']['split']==sp];rr=[r for r in total if r['validReference']];groups={br:[r for r in rr if r['spec']['band']==br] for br in BANDS}
        out['splits'][sp]={'planned':len(total),'valid':len(rr),'games':len({r['spec']['game'] for r in rr}),'players':len({r['spec']['player']['id'] for r in rr}),'bands':{str(br):{'positions':len(v),'games':len({r['spec']['game'] for r in v}),'players':len({r['spec']['player']['id'] for r in v}),'meanRating':mean([r['spec']['player']['rating'] for r in v]),'metrics':summarize(v),'phases':{ph:summarize([r for r in v if r['spec']['phase']==ph]) for ph in ('opening','middle','end')}} for br,v in groups.items()},'equivalence':{arm:paired_estimate(groups,arm) for arm in ARMS}}
    write(a.publish,out);write(a.out/'raw.json',{'plan':p,'rows':rows});print('TEST',out['splits']['test']['equivalence'],flush=True)
def selftest():
    assert band(1400)==1400 and band(1500)==1600 and band(2899)==2800 and band(1399) is None
    assert crossing([(1400,.1,10),(2000,0,10),(2600,-.1,10)])['elo']==2000
    assert crossing([(1400,.1,10),(2000,.1,10),(2600,.1,10)])['status']=='above_observed_range'
    assert crossing([(1400,-.1,10),(2000,-.1,10),(2600,-.1,10)])['status']=='below_observed_range'
    assert iso_decreasing([(1,0,1),(2,2,1),(3,-1,1)])==[(1,1),(2,1),(3,-1)]
    assert norm('García, José')==norm('Garcia, Jose')
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('plan','evaluate','merge','selftest'));p.add_argument('--inputs',type=pathlib.Path,default=pathlib.Path('work/fide-inputs'));p.add_argument('--plan',type=pathlib.Path,default=pathlib.Path('work/fide-plan.json'));p.add_argument('--games',type=int,default=100);p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/fide-results'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage15/assessment.json'));p.add_argument('--builds',type=pathlib.Path,default=pathlib.Path('work/stage9-build'));p.add_argument('--sf',type=pathlib.Path,default=pathlib.Path('work/sf/stockfish-18-lite-single.js'));p.add_argument('--shard',type=int,choices=range(SHARDS),default=0);p.add_argument('--smoke',action='store_true');p.add_argument('--run-id',default='local');a=p.parse_args()
    if a.mode=='selftest':selftest()
    else:globals()[a.mode](a)
