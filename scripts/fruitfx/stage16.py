#!/usr/bin/env python3
"""External, multi-event and time-budget replication of the phase-15 FIDE pilot."""
import argparse, collections, hashlib, io, pathlib, random, re, statistics, time, zipfile
from contextlib import ExitStack
import chess, chess.engine, chess.pgn
import stage15 as prev
from build import digest
from stage10 import HASHES, SF_SHA, key, phase, ref, reference_valid
from stage15 import (read,write,mean,match,band,split,norm,replay,measures,paired_estimate)
SEED=28437
DEPTH=14
SHARDS=40
MODELS=('original','fx3','single_local')
BUDGETS=(100,500,1000,3000)
ARMS=tuple(f'{k}_{t}ms' for k in MODELS for t in BUDGETS)+('sf_depth6','sf_depth10')
BANDS=prev.BANDS
EVENTS={
 'olym26':('sep26','2026.09.',16,27,'samarkand2026','46th Olympiad 2026'),
 'olymw26':('sep26','2026.09.',16,27,'samarkand2026','46th Olympiad Women 2026'),
 'cheurind25':('mar25','2025.03.',15,26,'europe2025','25th ch-EUR Indiv 2025'),
 'reykop25':('apr25','2025.04.',9,15,'reykjavik2025','Reykjavik Open 2025'),
}
SOURCES={
 'olym26.pgn':'f27242bba6dc62258fbb51358600841439bde5d201bea75ed6c1270f46893a59',
 'olymw26.pgn':'365ba782106d3d9172482c0a840e03bce35d974ff0f74b2aad5d9dc682b94b37',
 'cheurind25.pgn':'6d46f355d2ef5e6fb16e6b56604a3e567b7765b853c09d8404b072646b6cbbaf',
 'reykop25.pgn':'6cfbeac4ef450deb7456fb4464de71917ac3de1beeda47b43e530fab6aadfe36',
 'sep26.zip':'4756bc132a0bef42a44d04ccd453cdcbb705be14bc97ccaa68d8e123e48964d7',
 'apr25.zip':'99c650d786bbea72c715e36cbc18fe823946daaec4123a3c70cb6617377589fe',
 'mar25.zip':'afdede4c3cd3933fd834f2d033185db083f08d9cda577da7eef68a3e9d631d89',
}
PRIOR_SHA='a0eaf4eb6a80a03526147b25f47132578aaccec73838f976e86f3bdae567f9be'
QUOTAS={'samarkand2026':150,'europe2025':40,'reykjavik2025':35}
GROUPS=tuple(QUOTAS)
def hk(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def list_file(path,month):
    with zipfile.ZipFile(path) as z:
        names=[n for n in z.namelist() if n.lower().endswith('.txt')]
        assert len(names)==1
        raw=z.read(names[0])
    try:s=raw.decode('utf-8-sig')
    except UnicodeDecodeError:s=raw.decode('latin-1')
    lines=s.splitlines();h=lines[0].lower()
    i,j,k=h.index('name'),h.index('fed'),h.index(month)
    # Require month-specific official header so the wrong monthly archive cannot silently pass.
    ids={};names=collections.defaultdict(list)
    for l in lines[1:]:
        fid=l[:i].strip();name=l[i:j].strip();rating=l[k:k+4].strip()
        if not fid.isdigit() or not rating.isdigit() or not 1000<=int(rating)<=3000 or not name:continue
        r={'id':fid,'name':name,'rating':int(rating),'fed':l[j:j+3].strip()}
        if fid in ids:raise ValueError('duplicate FIDE ID')
        ids[fid]=r;names[norm(name)].append(r)
    assert len(ids)>100000,(month,len(ids))
    return ids,names

def plan(a):
    assert digest(a.previous)==PRIOR_SHA, 'wrong phase-15 plan'
    prior=read(a.previous);assert prior['schema']=='matefx-fide-pilot-v1'
    actual={n:digest(a.inputs/n) for n in SOURCES};assert actual==SOURCES,actual
    seen={key(r['fen']) for r in prior['rows']}
    prior_players={r[k]['id']:r['split'] for r in prior['rows'] for k in ('player','opponent')}
    assert all(split(fid)==s for fid,s in prior_players.items())
    old_pos=len(seen);pools=collections.defaultdict(list);counts={};seen_games=set()
    # Read one monthly rating list at a time; preserve full histories only for a small deterministic subset of roots.
    for month in sorted({x[0] for x in EVENTS.values()}):
        ids,names=list_file(a.inputs/(month+'.zip'),month)
        for filename,(mo,date,lo,hi,group,event) in EVENTS.items():
            if mo!=month:continue
            counter=collections.Counter();counts[filename]=counter
            raw=(a.inputs/(filename+'.pgn')).read_bytes()
            try:s=raw.decode('utf-8-sig')
            except UnicodeDecodeError:s=raw.decode('latin-1')
            f=io.StringIO(s)
            while (g:=chess.pgn.read_game(f)) is not None:
                counter['pgnGames']+=1
                h=g.headers;d=h.get('Date','')
                if (g.errors or not d.startswith(date) or not d[-2:].isdigit() or not lo<=int(d[-2:])<=hi
                    or h.get('Event')!=event or h.get('Result') not in ('1-0','0-1','1/2-1/2')
                    or g.board().fen()!=chess.Board().fen()):
                    counter['invalidDateEventOrGame']+=1;continue
                players={c:match(h,c,ids,names) for c in ('White','Black')}
                if not all(players.values()):counter['unverifiedPlayerOrRating']+=1;continue
                moves=list(g.mainline_moves())
                if len(moves)<24:counter['shortGame']+=1;continue
                gid=hashlib.sha256(('|'.join([filename,d,players['White']['id'],players['Black']['id'],h.get('Round',''),' '.join(m.uci() for m in moves)])).encode()).hexdigest()[:24]
                # Also deduplicate the same game if it appears in two sources.
                fingerprint=(d,players['White']['id'],players['Black']['id'],tuple(m.uci() for m in moves))
                if fingerprint in seen_games:counter['duplicateGame']+=1;continue
                seen_games.add(fingerprint)
                if split(players['White']['id'])!=split(players['Black']['id']):
                    counter['crossSplitGame']+=1;continue
                counter['verifiedGames']+=1
                b=g.board();roots=collections.defaultdict(list)
                for ply,m in enumerate(moves):
                    side='White' if b.turn else 'Black';player=players[side];br=band(player['rating'])
                    if ply>=16 and br is not None and b.legal_moves.count()>=2 and not b.is_game_over(claim_draw=False):
                        fen=b.fen(en_passant='legal')
                        if key(fen) not in seen:
                            row={'id':gid+'-'+str(ply),'game':gid,'ply':ply,'fen':fen,'phase':phase(b),'side':side,'humanMove':m.uci(),'player':player,'opponent':players['Black' if b.turn else 'White'],'band':br,'split':split(player['id']),'section':filename,'eventGroup':group,'ratingMonth':month,'date':d,'round':h.get('Round',''),'event':event}
                            roots[side,row['phase']].append(row)
                    b.push(m)
                ucis=[m.uci() for m in moves]
                for side in ('White','Black'):
                    selected=[]
                    for ph in ('opening','middle','end'):
                        selected+=sorted(roots[side,ph],key=lambda r:hk(r['id']))[:8]
                    if selected:
                        for r in selected:r['history']=ucis[:r['ply']]
                        player=players[side];pools[group,split(player['id']),band(player['rating'])].append((gid,player['id'],selected))
        del ids,names
    used=set();nplayer=collections.Counter();out=[];coverage={}
    for group in GROUPS:
        coverage[group]={}
        for sp in ('train','test'):
            target=QUOTAS[group]*(6 if sp=='train' else 4)//10
            got=collections.Counter();phases=collections.Counter()
            byband={br:sorted(pools[group,sp,br],key=lambda x:hk(x[0]+x[1])) for br in BANDS}
            while True:
                progress=False
                for br in BANDS:
                    if got[br]>=target:continue
                    # Limit repeated focal players within and between tournaments; keep groups comparable.
                    cands=[x for x in byband[br] if x[0] not in used and nplayer[x[1]]<5 and any(key(r['fen']) not in seen for r in x[2])]
                    if not cands:continue
                    gid,fid,rs=min(cands,key=lambda x:(nplayer[x[1]],hk(x[0]+x[1])))
                    picked=[]
                    for r in sorted(rs,key=lambda r:(phases[br,r['phase']],hk(r['id']))):
                        if key(r['fen']) in seen or any(abs(r['ply']-q['ply'])<8 for q in picked):continue
                        picked.append(r);seen.add(key(r['fen']));phases[br,r['phase']]+=1
                        if len(picked)==2:break
                    assert picked
                    used.add(gid);nplayer[fid]+=1;got[br]+=1;out.extend(picked);progress=True
                if not progress:break
            coverage[group][sp]={str(br):{'candidateGameSides':len(pools[group,sp,br]),'selectedGames':got[br],'targetGames':target} for br in BANDS}
    assert len(out)==len({r['id'] for r in out})==len(seen)-old_pos
    assert not {r[k]['id'] for r in out if r['split']=='train' for k in ('player','opponent')}&{r[k]['id'] for r in out if r['split']=='test' for k in ('player','opponent')}
    assert all(prior_players.get(r[k]['id'],r['split'])==r['split'] for r in out for k in ('player','opponent'))
    assert len(out)>=1500 and len({r['eventGroup'] for r in out})==3
    for r in out:replay(r)
    write(a.plan,{'schema':'matefx-fide-stage16-plan-v1','seed':SEED,'referenceDepth':DEPTH,'arms':list(ARMS),'budgetMs':list(BUDGETS),'previousPlanSHA256':PRIOR_SHA,'sourceSHA256':actual,'events':{k:list(v) for k,v in EVENTS.items()},'counts':counts,'coverage':coverage,'rows':sorted(out,key=lambda r:hk('shard:'+r['id']))})
    print('PLAN',len(out),'positions',len(used),'games',len({r['player']['id'] for r in out}),'players',counts,coverage,flush=True)

def config(a):
    return {'runId':a.run_id,'planSHA256':digest(a.plan),'codeSHA256':digest(pathlib.Path(__file__)),'modelSHA256':{k:HASHES[k] for k in MODELS},'stockfishSHA256':SF_SHA,'referenceDepth':DEPTH,'budgetsMs':list(BUDGETS),'smoke':a.smoke}
def pick(e,b,limit):
    t=time.monotonic();res=e.play(b,limit,game=object(),info=chess.engine.INFO_ALL)
    assert res.move in b.legal_moves
    return res.move.uci(),{**{k:res.info[k] for k in ('depth','nodes','time','seldepth') if k in res.info},'wallSeconds':time.monotonic()-t}
def evaluate(a):
    p=read(a.plan);assert p['schema']=='matefx-fide-stage16-plan-v1' and p['arms']==list(ARMS) and p['sourceSHA256']==SOURCES
    cfg=config(a)
    for ext,h in SF_SHA.items():assert digest(a.sf.with_suffix('.'+ext))==h
    specs=p['rows'][a.shard::SHARDS]
    if a.smoke:specs=specs[:1]
    with ExitStack() as stack:
        native={}
        for k in MODELS:
            f=a.builds/k/'src/fruit';assert digest(f)==HASHES[k];f.chmod(0o755)
            e=stack.enter_context(chess.engine.SimpleEngine.popen_uci(str(f.resolve()),timeout=120))
            e.configure({q:v for q,v in {'Hash':64,'OwnBook':False,'Threads':1}.items() if q in e.options});native[k]=e
        sf=stack.enter_context(chess.engine.SimpleEngine.popen_uci(['node',str(a.sf.resolve())],timeout=420))
        sf.configure({k:v for k,v in {'Hash':64,'Threads':1,'Skill Level':20,'UCI_LimitStrength':False}.items() if k in sf.options});assert 'Stockfish 18 Lite' in sf.id['name']
        for s in specs:
            path=a.out/(s['id']+'.json')
            if path.exists():
                old=read(path);assert old['config']==cfg and old['spec']==s;continue
            b=replay(s);legal=sorted(m.uci() for m in b.legal_moves);t=time.monotonic()
            reference=ref(sf,b,DEPTH);valid=reference_valid(reference,legal,DEPTH)
            if not valid:reference=ref(sf,b,DEPTH);valid=reference_valid(reference,legal,DEPTH)
            if a.smoke:assert valid
            picks={};telemetry={}
            for arm in sorted(ARMS,key=lambda arm:hk(s['id']+arm)):
                if arm.startswith('sf_depth'):
                    e=sf;limit=chess.engine.Limit(depth=int(arm.replace('sf_depth','')))
                else:
                    model,ms=arm.rsplit('_',1);e=native[model];limit=chess.engine.Limit(time=int(ms[:-2])/1000)
                picks[arm],telemetry[arm]=pick(e,b,limit)
            assert set(picks)==set(ARMS) and all(v in legal for v in picks.values())
            write(path,{'config':cfg,'spec':s,'reference':reference,'validReference':valid,'picks':picks,'telemetry':telemetry,'elapsedSeconds':time.monotonic()-t})
            print('POSITION',s['id'],s['eventGroup'],s['split'],s['band'],'valid',valid,flush=True)

def summarize(rows):
    out={}
    for arm in ('human',)+ARMS:
        vals=[r['metrics'][arm] for r in rows];cp=[v['cp'] for v in vals if v['cp'] is not None]
        telemetry=[r['telemetry'][arm] for r in rows] if arm!='human' else []
        out[arm]={'n':len(vals),'meanWdlLoss':mean([v['loss'] for v in vals]),'meanCpLoss':mean(cp),'cpN':len(cp),'top1':mean([v['top1'] for v in vals]),'mateMissed':sum(v['mateMissed'] for v in vals),'meanDepth':mean([v['depth'] for v in telemetry if 'depth' in v]),'meanNodes':mean([v['nodes'] for v in telemetry if 'nodes' in v]),'meanWallSeconds':mean([v['wallSeconds'] for v in telemetry])}
    return out
def paired_loss(rows,arm,control):
    by=collections.defaultdict(list)
    for r in rows:by[r['spec']['player']['id']].append(r['metrics'][arm]['loss']-r['metrics'][control]['loss'])
    vals=[mean(v) for v in by.values()]
    if len(vals)<5:return {'players':len(vals),'delta':mean(vals),'ci95':None}
    rng=random.Random(SEED);bs=sorted(mean(rng.choices(vals,k=len(vals))) for _ in range(1000))
    return {'players':len(vals),'delta':mean(vals),'ci95':[bs[25],bs[974]]}
def panel(total):
    rr=[r for r in total if r['validReference']]
    groups={br:[r for r in rr if r['spec']['band']==br] for br in BANDS}
    return {'planned':len(total),'valid':len(rr),'games':len({r['spec']['game'] for r in rr}),'players':len({r['spec']['player']['id'] for r in rr}),
        'metrics':summarize(rr),'bands':{str(br):{'positions':len(v),'games':len({r['spec']['game'] for r in v}),'players':len({r['spec']['player']['id'] for r in v}),'meanRating':mean([r['spec']['player']['rating'] for r in v]),'metrics':summarize(v)} for br,v in groups.items()},
        'equivalence':{arm:paired_estimate(groups,arm) for arm in ARMS},
        'pairedAgainstOriginal':{f'{k}_{t}ms':paired_loss(rr,f'{k}_{t}ms',f'original_{t}ms') for k in ('fx3','single_local') for t in BUDGETS},
        'pairedTimeGain':{f'{k}_{t}ms':paired_loss(rr,f'{k}_{t}ms',f'{k}_100ms') for k in MODELS for t in BUDGETS[1:]}}
def merge(a):
    p=read(a.plan);cfg=config(a);rows=[]
    for s in p['rows']:
        r=read(a.out/(s['id']+'.json'));assert r['spec']==s and r['config']==cfg and not cfg['smoke']
        b=replay(s);legal=sorted(m.uci() for m in b.legal_moves)
        assert r['validReference']==reference_valid(r['reference'],legal,DEPTH) and set(r['picks'])==set(ARMS)==set(r['telemetry']) and all(v in legal for v in r['picks'].values())
        if r['validReference']:r['metrics']=measures(r)
        rows.append(r)
    assert len(rows)==len(p['rows'])
    out={'schema':'matefx-fide-stage16-assessment-v1','config':cfg,'sourceSHA256':SOURCES,'previousPlanSHA256':PRIOR_SHA,'coverage':p['coverage'],'selectionCounts':p['counts'],'plannedPositions':len(rows),'validReference':sum(r['validReference'] for r in rows),'warning':'Calibración descriptiva de calidad de decisión, no rating competitivo ni Elo humano de uso mental. Sesgos por torneo, muestra, referencia WDL y presupuesto/hardware; usar ambas particiones, no extrapolar. Diferencias pareadas negativas favorecen el modelo comparado. IC exploratorios, por jugador focal; dependencia por oponentes y comparaciones múltiples no ajustadas.','primaryPanel':'pooled/test','panels':{}}
    for g in ('pooled',*GROUPS):
        out['panels'][g]={sp:panel([r for r in rows if r['spec']['split']==sp and (g=='pooled' or r['spec']['eventGroup']==g)]) for sp in ('train','test')}
    write(a.publish,out);write(a.out/'raw.json',{'plan':p,'rows':rows})
    print('TEST',[(k,v['elo'],v['status']) for k,v in out['panels']['pooled']['test']['equivalence'].items()],flush=True)
def selftest():
    prev.selftest()
    assert len(ARMS)==14 and len(set(ARMS))==14 and max(BUDGETS)==3000
    x=[{'spec':{'player':{'id':str(i)}},'metrics':{'a':{'loss':.1},'b':{'loss':.2}}} for i in range(10)]
    z=paired_loss(x,'a','b');assert abs(z['delta']+.1)<1e-9 and z['ci95'][0]<0
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('plan','evaluate','merge','selftest'));p.add_argument('--inputs',type=pathlib.Path,default=pathlib.Path('work/inputs'));p.add_argument('--previous',type=pathlib.Path,default=pathlib.Path('work/previous/fide-plan.json'));p.add_argument('--plan',type=pathlib.Path,default=pathlib.Path('work/stage16-plan.json'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/stage16-results'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage16/assessment.json'));p.add_argument('--builds',type=pathlib.Path,default=pathlib.Path('work/stage9-build'));p.add_argument('--sf',type=pathlib.Path,default=pathlib.Path('work/sf/stockfish-18-lite-single.js'));p.add_argument('--shard',type=int,choices=range(SHARDS),default=0);p.add_argument('--smoke',action='store_true');p.add_argument('--run-id',default='local');a=p.parse_args()
    if a.mode=='selftest':selftest()
    else:globals()[a.mode](a)
