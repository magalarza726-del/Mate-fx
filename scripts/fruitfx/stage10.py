#!/usr/bin/env python3
"""Frozen Fruit-FX static decision-ranking study, no Fruit search or fitting."""
import argparse, hashlib, math, pathlib, random, statistics
from collections import Counter, defaultdict
from contextlib import ExitStack
import chess, chess.engine
from engine import Fruit
from evaluate import ROOT, read, write, verify_game
from build import digest

MODELS=('original','fx3','single_local','sl6')
HASHES=dict(zip(MODELS,('9ea99213195508a2b78840f2104f097dbe59d21de59a634e89e64983afef383e','8022e00f90c771d7857b163954893c3ca028853c8dba21fb4e275b79efafc891','b8959d61c50a19ea7052b60e4277348e4d1e5ab565462ab9c52b6789ca159bcb','d1c604b82f3659810d02e63af06ffdaa5bbd32a306c80524753505aa29dafd98')))
SEED=28431; SHARDS=6; COUNTS={'validation':16,'test':12}; DEPTH={'validation':11,'test':12}; PHASES=('end','middle','opening')
SF_SHA={'js':'80eff4db8e42b676bea3a9521ce3df6d2e305e12fcec2ad59f153320e09b0892','wasm':'a8fbc05ec6920b56d7485826dcb02c5ffd2826bcbf751cf973046f237a9096f1'}

def key(fen):return ' '.join(fen.split()[:4])
def hashed(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def phase(b):
    n=sum(len(b.pieces(t,c))*w for t,w in ((chess.KNIGHT,1),(chess.BISHOP,1),(chess.ROOK,2),(chess.QUEEN,4)) for c in (True,False))
    return 'opening' if n>=18 else 'end' if n<=6 else 'middle'
def outcome_score(b,side):
    o=b.outcome(claim_draw=False)
    if o is None:return None
    return {'cp':0 if o.winner is None else None,'mate':None if o.winner is None else (1 if o.winner==side else -1)}
def eligible(b):
    side=b.turn; n=0
    for m in b.legal_moves:
        b.push(m)
        n+=not b.is_check() or outcome_score(b,side) is not None
        b.pop()
    return n>=2

def plan(a):
    manifest=read(a.root/'manifest.json'); parts_path=a.root.parent/'fruit-lab-data/full/ablation.json'; parts=read(parts_path)
    assert parts['corpusManifestSha256']==digest(a.root/'manifest.json')
    entries={g['id']:g for g in manifest['games']}; groups={k:v['games'] for k,v in parts['parts'].items()}
    assert len(set(sum(groups.values(),[])))==len(entries)==1000 and not set(groups['train'])&set(groups['test'])
    banned=set()
    for gid in groups['train']:
        banned.update(key(r['fen']) for r in read(a.root/'games'/(gid+'.json'))['positions'])
    rows=[]; used=set(); seen=set(banned)
    for split,n in COUNTS.items():
        pools=defaultdict(list)
        for gid in sorted(groups[split],key=hashed):
            p=a.root/'games'/(gid+'.json'); sha=digest(p)
            for b,r in verify_game(entries[gid],read(p),manifest):
                if key(r['fen']) in banned or b.is_game_over(claim_draw=False) or not eligible(b):continue
                row={'id':gid,'split':split,'group':entries[gid]['group'],'ply':r['ply'],'fen':r['fen'],'phase':phase(b),'side':'white' if b.turn else 'black','sha256':sha}
                pools[(row['phase'],row['side'])].append(row)
        # End first (rarer); within phase alternate balanced colors. Never use more than one root per game.
        for ph in PHASES:
            for side in ('white','black'):
                count=0
                for row in sorted(pools[(ph,side)],key=lambda r:hashed(r['id']+':'+str(r['ply']))):
                    if row['id'] in used or key(row['fen']) in seen:continue
                    rows.append(row);used.add(row['id']);seen.add(key(row['fen']));count+=1
                    if count==n:break
                if count!=n:raise ValueError(f'Insufficient stratum {split} {ph} {side}: {count}/{n}')
    # Interleave phases and colors across workers deterministically.
    rows.sort(key=lambda r:hashed('shard:'+r['id']))
    write(a.plan,{'schema':'fruitfx-stage10-plan-v1','seed':SEED,'corpusManifestSha256':digest(a.root/'manifest.json'),'splitSha256':digest(parts_path),'counts':COUNTS,'depth':DEPTH,'rows':rows})
    print('PLAN',len(rows),dict(Counter((r['split'],r['phase'],r['side']) for r in rows)),flush=True)

def rank_value(s):
    if s['mate'] is not None:
        m=s['mate'];return (100000-abs(m)) if m>0 else (-100000+abs(m))
    return s['cp']
def score(s):return {'cp':s.score(),'mate':s.mate()}
def ref(sf,b,depth):
    legal=sorted(b.legal_moves,key=lambda m:m.uci())
    infos=sf.analyse(b,chess.engine.Limit(depth=depth),multipv=len(legal),game=object(),info=chess.engine.INFO_ALL)
    out={}
    for i in infos:
        if not i.get('pv') or 'score' not in i:continue
        m=i['pv'][0].uci();out[m]={**score(i['score'].pov(b.turn)),'depth':i.get('depth',0),'nodes':i.get('nodes'),'bound':bool(i.get('lowerbound') or i.get('upperbound'))}
    return out

def reference_valid(reference,legal,depth):
    return set(reference)==set(legal) and all(not x['bound'] and x['depth']>=depth and (x['cp'] is None)!=(x['mate'] is None) for x in reference.values())

def evaluate(a):
    p=read(a.plan);m=read(a.root/'manifest.json');builds=read(a.builds/'stage9-builds.json')
    assert p['corpusManifestSha256']==digest(a.root/'manifest.json') and p['depth']==DEPTH and p['counts']==COUNTS
    for ext,sha in SF_SHA.items():assert digest(a.sf.with_suffix('.'+ext))==sha
    entries={g['id']:g for g in m['games']}
    rows=[r for r in p['rows'] if r['split']==a.split][a.shard::SHARDS]
    if a.smoke:rows=rows[:1]
    config={'planSha256':digest(a.plan),'corpusManifestSha256':p['corpusManifestSha256'],'buildManifestSha256':digest(a.builds/'stage9-builds.json'),'models':HASHES,'stockfishSha256':SF_SHA,'depth':DEPTH[a.split],'split':a.split,'runId':a.run_id,'smoke':a.smoke}
    with ExitStack() as stack:
        eng={}
        for k,h in HASHES.items():
            f=a.builds/builds['models'][k]['binary'];assert digest(f)==h==builds['models'][k]['sha256'];f.chmod(0o755)
            eng[k]=stack.enter_context(Fruit(f,timeout=60))
        sf=stack.enter_context(chess.engine.SimpleEngine.popen_uci(['node',str(a.sf.resolve())],timeout=180))
        sf.configure({k:v for k,v in [('Hash',64),('Threads',1),('Skill Level',20),('UCI_LimitStrength',False)] if k in sf.options})
        assert 'Stockfish 18 Lite' in sf.id['name'],sf.id
        for spec in rows:
            path=a.out/f"{spec['id']}-{spec['ply']}.json";src=a.root/'games'/(spec['id']+'.json');assert digest(src)==spec['sha256']
            if path.exists():
                prev=read(path);assert prev['spec']==spec and prev['config']==config;continue
            b=next(b for b,r in verify_game(entries[spec['id']],read(src),m) if r['ply']==spec['ply']);assert b.fen(en_passant='legal')==spec['fen']
            side=b.turn; sign=1 if side else -1
            root={k:e.static(b) for k,e in eng.items()}
            moves={}
            for mv in sorted(b.legal_moves,key=lambda m:m.uci()):
                san=b.san(mv);b.push(mv);t=outcome_score(b,side);check=b.is_check();scores={};queen_count=sum(len(b.pieces(chess.QUEEN,c)) for c in (True,False));mobile_count=sum(len(b.pieces(pt,c)) for c in (True,False) for pt in (chess.KNIGHT,chess.BISHOP,chess.ROOK,chess.QUEEN))
                for k,e in eng.items():
                    if t is not None:scores[k]=t
                    elif check:scores[k]=None
                    else:
                        v=e.static(b);assert v['cp'] is not None,(spec,mv,k);scores[k]={'cp':sign*v['cp'],'mate':None}
                moves[mv.uci()]={'san':san,'check':check,'terminal':t is not None,'scores':scores,'queenCount':queen_count,'mobileCount':mobile_count};b.pop()
            reference=ref(sf,b,DEPTH[a.split]);valid=reference_valid(reference,moves,DEPTH[a.split])
            if not valid:
                # Retry from a fresh hash without altering the preregistered depth.
                reference=ref(sf,b,DEPTH[a.split]);valid=reference_valid(reference,moves,DEPTH[a.split])
            for u,v in moves.items():v['reference']=reference.get(u)
            root_scores={k:None if v['cp'] is None else sign*v['cp'] for k,v in root.items()}
            write(path,{'config':config,'spec':spec,'rootStatic':root_scores,'referenceValid':valid,'moves':moves})
            print('POSITION',a.split,a.shard,spec['id'],spec['ply'],len(moves),sum(v['scores']['sl6'] is not None for v in moves.values()),valid,flush=True)

def avg(x):return statistics.mean(x) if x else None
def ranks(values):
    order=sorted(range(len(values)),key=lambda i:values[i]);out=[0.]*len(values);j=0
    while j<len(order):
        k=j+1
        while k<len(order) and values[order[k]]==values[order[j]]:k+=1
        for q in order[j:k]:out[q]=(j+k-1)/2
        j=k
    return out
def spearman(x,y):
    if len(x)<2 or len(set(x))<2 or len(set(y))<2:return None
    return statistics.correlation(ranks(x),ranks(y))
def cls(cp):return 1 if cp>25 else -1 if cp< -25 else 0

def metrics_for(row,k):
    if not row['referenceValid']:return None
    legal=row['moves'];eligible={u:v for u,v in legal.items() if v['scores'][k] is not None}
    assert len(eligible)>=2
    refvals={u:rank_value(v['reference']) for u,v in legal.items()};stvals={u:rank_value(v['scores'][k]) for u,v in eligible.items()}
    ordered=sorted(eligible,key=lambda u:(-stvals[u],u));chosen=ordered[0]
    best=max(refvals.values());restricted=max(refvals[u] for u in eligible);best_ref=next(legal[u]['reference'] for u in sorted(legal) if refvals[u]==best);chosen_ref=legal[chosen]['reference'];restricted_ref=next(legal[u]['reference'] for u in sorted(eligible) if refvals[u]==restricted)
    cp_loss=best_ref['cp']-chosen_ref['cp'] if best_ref['cp'] is not None and chosen_ref['cp'] is not None else None
    restricted_loss=restricted_ref['cp']-chosen_ref['cp'] if restricted_ref['cp'] is not None and chosen_ref['cp'] is not None else None
    root=row['rootStatic'][k]; root_ref=best_ref['cp']
    cp_pairs=[(v['scores'][k]['cp'],v['reference']['cp']) for v in eligible.values() if v['scores'][k]['cp'] is not None and v['reference']['cp'] is not None]
    return {'top1':int(refvals[chosen]==best),'top3':int(any(refvals[u]==best for u in ordered[:3])),'eligibleTop1':int(refvals[chosen]==restricted),'eligibleTop3':int(any(refvals[u]==restricted for u in ordered[:3])),'globalBestEligible':int(best==restricted),'spearman':spearman(list(stvals.values()),[refvals[u] for u in stvals]),'lossCp':cp_loss,'eligibleLossCp':restricted_loss,'missWinningMate':int(best_ref['mate'] is not None and best_ref['mate']>0 and not(chosen_ref['mate'] is not None and chosen_ref['mate']>0)),'rootErrorCp':None if root is None or root_ref is None else root-root_ref,'rootSignCorrect':None if root is None or root_ref is None else int(cls(root)==cls(root_ref)),'whiteAdvantageMiss':None if root is None or root_ref is None or (root_ref if row.get('spec',{}).get('side','white')=='white' else -root_ref)<=25 else int((root if row.get('spec',{}).get('side','white')=='white' else -root)<=25),'candidateMAECp':avg([abs(x-y) for x,y in cp_pairs]),'candidateBiasCp':avg([x-y for x,y in cp_pairs]),'topTieCount':sum(v==stvals[chosen] for v in stvals.values()),'chosen':chosen,'evaluated':len(eligible),'legal':len(legal)}

FIELDS=('top1','top3','eligibleTop1','eligibleTop3','globalBestEligible','spearman','lossCp','eligibleLossCp','missWinningMate','rootSignCorrect','whiteAdvantageMiss','candidateMAECp','candidateBiasCp','topTieCount','evaluated','legal')
def summarize(rows,k):
    ms=[metrics_for(r,k) for r in rows]; ms=[m for m in ms if m is not None]
    out={'n':len(ms)}
    for f in FIELDS:
        v=[x[f] for x in ms if x[f] is not None];out[f]=avg(v);out[f+'N']=len(v)
    errors=[m['rootErrorCp'] for m in ms if m['rootErrorCp'] is not None];out['rootMAECp']=avg([abs(x) for x in errors]);out['rootBiasMoverCp']=avg(errors);out['rootMAECpN']=len(errors)
    losses=[m['lossCp'] for m in ms if m['lossCp'] is not None];out['medianLossCp']=statistics.median(losses) if losses else None;out['lossOver100']=avg([int(x>100) for x in losses]);out['lossOver200']=avg([int(x>200) for x in losses]);out['chosenMoves']={r['spec']['id']:metrics_for(r,k)['chosen'] for r in rows if r['referenceValid']}
    return out

def paired_ci(rows,k,field):
    v=[]
    for r in rows:
        if not r['referenceValid']:continue
        x=metrics_for(r,k)[field];y=metrics_for(r,'fx3')[field]
        if x is not None and y is not None:v.append(x-y)
    if not v:return {'n':0,'mean':None,'ci95':None}
    rnd=random.Random(SEED); boot=sorted(statistics.mean(rnd.choices(v,k=len(v))) for _ in range(3000));return {'n':len(v),'mean':avg(v),'ci95':[boot[75],boot[2924]]}

def merge(a):
    plan=read(a.plan); rows=[]
    for r in plan['rows']:
        path=a.out/f"{r['id']}-{r['ply']}.json";v=read(path)
        assert v['spec']==r and v['config']['planSha256']==digest(a.plan) and v['config']['models']==HASHES and v['config']['stockfishSha256']==SF_SHA and v['config']['depth']==DEPTH[r['split']] and not v['config']['smoke'] and v['config']['runId']==a.run_id
        assert digest(a.root/'games'/(r['id']+'.json'))==r['sha256']
        b=chess.Board(r['fen']);assert set(v['moves'])=={m.uci() for m in b.legal_moves}
        assert all(set(x['scores'])==set(MODELS) and len({s is None for s in x['scores'].values()})==1 for x in v['moves'].values())
        rows.append(v)
    assert len(rows)==sum(COUNTS.values())*6
    result={'schema':'fruitfx-stage10-assessment-v1','config':{'corpusManifestSha256':plan['corpusManifestSha256'],'planSha256':digest(a.plan),'splitSha256':plan['splitSha256'],'buildManifestSha256':rows[0]['config']['buildManifestSha256'],'runId':a.run_id,'depth':DEPTH,'models':HASHES,'stockfishSha256':SF_SHA,'seed':SEED},'splits':{},'complexity':{'original':{'channels':2,'mobilityFamilies':4,'kingAttackLoop':True,'stormLoop':True},'fx3':{'channels':2,'mobilityFamilies':4,'kingAttackLoop':False,'stormLoop':False},'single_local':{'channels':1,'mobilityFamilies':4,'kingAttackLoop':False,'stormLoop':False},'sl6':{'channels':1,'mobilityFamilies':3,'kingAttackLoop':False,'stormLoop':False}},'warning':'Estudio interno estratificado, sin ajuste ni búsqueda Fruit. Jaques no terminales sin puntuación estática se excluyen de la lista elegible; Top-1/3 globales y pérdidas globales conservan el coste de esta exclusión. Referencia MultiPV a profundidad fija, no verdad perfecta. Mates se ordenan aparte y no se convierten en centipeones. Complejidad estructural, no tiempo humano medido. IC exploratorios pareados vs FX3.'}
    for split in COUNTS:
        rr=[r for r in rows if r['spec']['split']==split]; assert len(rr)==COUNTS[split]*6 and len({r['spec']['id'] for r in rr})==len(rr)
        result['splits'][split]={'planned':len(rr),'validReference':sum(r['referenceValid'] for r in rr),'legalMoves':sum(len(r['moves']) for r in rr),'eligibleMoves':sum(sum(v['scores']['sl6'] is not None for v in r['moves'].values()) for r in rr),'queenMobilityInstancesOmitted':sum(sum(v['queenCount'] for v in r['moves'].values() if v['scores']['sl6'] is not None and not v['terminal']) for r in rr),'groupCounts':dict(Counter(r['spec']['group'] for r in rr)),'metrics':{k:summarize(rr,k) for k in MODELS},'byPhase':{ph:{k:summarize([r for r in rr if r['spec']['phase']==ph],k) for k in MODELS} for ph in PHASES},'pairedVsFX3':{k:{f:paired_ci(rr,k,f) for f in ('top1','top3','spearman','lossCp','eligibleLossCp')} for k in MODELS if k!='fx3'}}
    write(a.publish,result);write(a.out/'raw.json',{'plan':plan,'rows':rows});print('SUMMARY',[(s,x['planned'],x['validReference'],{k:{f:m[f] for f in ('top1','top3','spearman','lossCp')} for k,m in x['metrics'].items()}) for s,x in result['splits'].items()],flush=True)

def selftest():
    assert ranks([1,1,3])==[.5,.5,2.] and spearman([1,2,3],[3,2,1])==-1
    assert rank_value({'cp':None,'mate':2})>rank_value({'cp':None,'mate':5})>rank_value({'cp':900,'mate':None})>rank_value({'cp':None,'mate':-5})>rank_value({'cp':None,'mate':-2})
    # Constant shift does not change ordering; excluded checking best must count as global miss.
    def s(cp): return {'cp':cp,'mate':None}
    row={'referenceValid':True,'rootStatic':{'sl6':-100},'moves':{'a':{'scores':{'sl6':s(-20)},'reference':s(80)},'b':{'scores':{'sl6':s(-90)},'reference':s(10)},'c':{'scores':{'sl6':None},'reference':s(120)}}}
    m=metrics_for(row,'sl6');assert m['chosen']=='a' and m['top1']==0 and m['eligibleTop1']==1 and m['lossCp']==40 and m['eligibleLossCp']==0 and m['spearman']==1
    print('SELFTEST OK',flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['plan','evaluate','merge','selftest']);p.add_argument('--root',type=pathlib.Path,default=ROOT);p.add_argument('--plan',type=pathlib.Path,default=pathlib.Path('work/decision-plan.json'));p.add_argument('--builds',type=pathlib.Path,default=pathlib.Path('work/stage9-build'));p.add_argument('--sf',type=pathlib.Path,default=pathlib.Path('work/sf/stockfish-18-lite-single.js'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/decision'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage10/assessment.json'));p.add_argument('--split',choices=COUNTS,default='validation');p.add_argument('--shard',type=int,choices=range(SHARDS),default=0);p.add_argument('--run-id',default='local');p.add_argument('--smoke',action='store_true');a=p.parse_args();{'plan':lambda:plan(a),'evaluate':lambda:evaluate(a),'merge':lambda:merge(a),'selftest':selftest}[a.mode]()
