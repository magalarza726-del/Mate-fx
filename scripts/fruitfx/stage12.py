#!/usr/bin/env python3
"""Single Local: compare candidate selection, and audit exact local score updates."""
import argparse, hashlib, pathlib, random, statistics
from collections import Counter
from contextlib import ExitStack
import chess
from build import digest
from engine import Fruit
from evaluate import ROOT,read,write,verify_game
from stage11 import check_reference,loss_result,terminal_value,MATERIAL,rank_value
from single_local_ledger import Ledger, pst_value, MATERIAL_SL

SEED=28433; SHARDS=6; POLICIES=('static','forcing','prefilter'); LEVELS={2:2,4:3,6:5}; INSIDE=2; MODEL='single_local'; SHA='b8959d61c50a19ea7052b60e4277348e4d1e5ab565462ab9c52b6789ca159bcb'
def hk(s):return hashlib.sha256(f'{SEED}:{s}'.encode()).hexdigest()
def avg(xs):return statistics.mean(xs) if xs else None

def plan(a):
    raw,report=check_reference(a);old=read(a.previous_plan);assert old['schema']=='fruitfx-stage11-plan-v1' and old['referenceRawSha256']==digest(a.reference)
    excluded=set(old['strictIds']);selected=[]
    for split in ('validation','test'):
        for ph in ('opening','middle','end'):
            for side in ('white','black'):
                avail=[r['spec'] for r in raw['rows'] if r['spec']['id'] not in excluded and (r['spec']['split'],r['spec']['phase'],r['spec']['side'])==(split,ph,side)]
                picked=sorted(avail,key=lambda s:hk(s['id']))[:4];assert len(picked)==4;selected+=picked
    assert len({r['id'] for r in selected})==48
    write(a.plan,{'schema':'fruitfx-stage12-plan-v1','referenceRawSha256':digest(a.reference),'previousPlanSha256':digest(a.previous_plan),'corpusManifestSha256':digest(a.root/'manifest.json'),'seed':SEED,'levels':LEVELS,'innerWidth':INSIDE,'policies':list(POLICIES),'rows':sorted(selected,key=lambda s:hk('shard:'+s['id']))})
    print('PLAN 48, previous strict panel excluded',flush=True)

def audit(e,b):
    parent=e.static(b);ledger=Ledger(b);counts=Counter();samples=[]
    if parent['cp'] is not None:ledger.verify(parent)
    for m in sorted(b.legal_moves,key=lambda m:m.uci()):
        child=b.copy(stack=True);child.push(m);new,cost=ledger.update(child)
        full=Ledger(child);assert new.components()==full.components(),(b.fen(),m,new.components(),full.components())
        counts.update(cost);counts['successors']+=1
        t=e.static(child)
        if t['cp'] is None:counts['skippedCheck']+=1;continue
        new.verify(t);counts['nativeVerified']+=1
        if 'activity' in t['terms']:counts['completeNativeTerms']+=1
        if 'pawns' in parent['terms'] and 'pawns' in t['terms'] and cost['pawnStructureReusable']:
            assert parent['terms']['pawns']==t['terms']['pawns'];counts['pawnReuseVerified']+=1
        if len(samples)<2:samples.append({'uci':m.uci(),'fen':child.fen(),'before':ledger.components(),'after':new.components(),'cost':dict(cost),'trace':t})
    return dict(counts),samples

def cheap(b,child,m):
    side=b.turn;sign=1 if side else -1;piece=b.piece_at(m.from_square);victim=b.piece_at(m.to_square)
    capture=100 if b.is_en_passant(m) else (MATERIAL_SL.get(victim.piece_type,0) if victim else 0)
    if b.is_en_passant(m):capture=85
    promotion=MATERIAL_SL[m.promotion]-85 if m.promotion else 0
    # Material/PST incremental delta for moved/captured/promoted pieces; castling rook PST=0.
    moved=child.piece_at(m.to_square);pst=sign*(pst_value(moved,m.to_square)-pst_value(piece,m.from_square)-(pst_value(victim,m.to_square) if victim else 0))
    if b.is_en_passant(m):
        target=m.to_square+(-8 if side else 8);pst-=sign*pst_value(b.piece_at(target),target)
    # Pseudo-attacks, so pinned pieces can overestimate danger; this is an ordering heuristic only.
    danger=0;attackers=child.attackers(not side,m.to_square);defenders=child.attackers(side,m.to_square)
    if moved and moved.piece_type!=chess.KING and attackers:
        value=MATERIAL_SL[moved.piece_type];least=min(MATERIAL_SL.get(child.piece_type_at(x),10000) for x in attackers)
        danger=value if not defenders else max(0,value-least)
    check=child.is_check();forcing=check or bool(m.promotion) or (b.is_capture(m) and capture+promotion>=danger)
    return capture+promotion+pst-danger+30*check+10*b.is_castling(m),forcing

class Search:
    def __init__(self,e,b,policy):self.e=e;self.side=b.turn;self.policy=policy;self.c=Counter()
    def evaluate(self,b,ply):
        self.c['scored']+=1;self.c['maxPly']=max(self.c['maxPly'],ply);assert ply<=6
        t=terminal_value(b,self.side,ply)
        if t is not None:self.c['terminal']+=1;return t,True
        if b.is_check():self.c['checkFallback']+=1;return sum(w*(len(b.pieces(t,self.side))-len(b.pieces(t,not self.side))) for t,w in MATERIAL.items()),False
        v=self.e.static(b);assert v['cp'] is not None;self.c['fullStaticCalls']+=1;return v['cp']*(1 if self.side else -1),False
    def visit(self,b,remaining,ply=0):
        self.c['expanded']+=1;assert remaining+ply==6;maxi=b.turn==self.side;w=5 if ply==0 else INSIDE
        moves=sorted(b.legal_moves,key=lambda m:m.uci());self.c['legalGenerated']+=len(moves)
        order=[]
        for m in moves:
            if self.policy=='static':q,f=0,False
            else:
                child=b.copy(stack=True);child.push(m);q,f=cheap(b,child,m);self.c['cheapScreens']+=1
                if child.is_checkmate():q=100000;f=True
            order.append((m,q,f))
        if self.policy=='prefilter':
            order.sort(key=lambda x:(-x[1],x[0].uci()));order=order[:min(len(order),2*w)]
        ranked=[]
        for m,q,f in order:
            b.push(m);v,t=self.evaluate(b,ply+1);b.pop();ranked.append((m.uci(),v,t,q,f))
        ranked.sort(key=lambda x:(-x[1] if maxi else x[1],x[0]));selected=ranked[:w]
        if self.policy=='forcing' and len(selected)>1 and not any(x[4] for x in selected):
            force=sorted((x for x in ranked if x[4]),key=lambda x:(-x[3],x[0]))
            if force:selected[-1]=force[0];self.c['forcingRescues']+=1
        # At horizon 1 use the best static of all screened candidates; selected list is for deeper expansion.
        ret={1:{'value':ranked[0][1],'ranking':[x[0] for x in ranked]}}
        if remaining>1:
            children={u:({h:{'value':v} for h in range(1,remaining)} if t else None) for u,v,t,_,_ in selected}
            for u,v,t,_,_ in selected:
                if t:continue
                b.push_uci(u);children[u]=self.visit(b,remaining-1,ply+1);b.pop()
            for h in range(2,remaining+1):
                # Root widths are preregistered 2/3/5; nested prefix; interior width 2.
                k=LEVELS.get(h,5) if ply==0 else INSIDE
                # Rescue a forcing candidate into the prefix, not just last of five.
                os=selected[:k]
                if self.policy=='forcing' and len(os)>1 and not any(x[4] for x in os):
                    f=next((x for x in selected if x[4]),None)
                    if f:os=os[:-1]+[f]
                seq=sorted(((x[0],children[x[0]][h-1]['value']) for x in os),key=lambda x:(-x[1] if maxi else x[1],x[0]));ret[h]={'value':seq[0][1],'ranking':[u for u,v in seq]}
        return ret
    def run(self,b):
        l=self.visit(b,6);return {str(h):{'move':l[h]['ranking'][0],'top3':l[h]['ranking'][:3],'cp':l[h]['value'] if abs(l[h]['value'])<99800 else None} for h in LEVELS},dict(self.c)

def execute(a):
    raw,report=check_reference(a);p=read(a.plan);assert p['referenceRawSha256']==digest(a.reference);references={r['spec']['id']:r for r in raw['rows']};manifest=read(a.root/'manifest.json');entries={g['id']:g for g in manifest['games']}
    jobs=[r for r in p['rows'] if r['split']==a.split][a.shard::SHARDS];jobs=jobs[:1] if a.smoke else jobs
    file=a.builds/'single_local/src/fruit';assert digest(file)==SHA;file.chmod(0o755)
    cfg={'runId':a.run_id,'planSha256':digest(a.plan),'referenceRawSha256':digest(a.reference),'modelSha256':SHA,'smoke':a.smoke}
    with Fruit(file,timeout=60) as e:
        for spec in jobs:
            src=a.root/'games'/(spec['id']+'.json');assert digest(src)==spec['sha256'];b=next(b for b,r in verify_game(entries[spec['id']],read(src),manifest) if r['ply']==spec['ply']);assert b.fen(en_passant='legal')==spec['fen']
            ac,samples=audit(e,b);modes={};counts={}
            for policy in POLICIES:modes[policy],counts[policy]=Search(e,b,policy).run(b)
            write(a.out/(spec['id']+'.json'),{'config':cfg,'spec':spec,'audit':ac,'auditSamples':samples,'policies':modes,'counts':counts});print('POSITION',spec['id'],a.split,a.shard,ac,flush=True)

def merge(a):
    raw,report=check_reference(a);p=read(a.plan);refs={r['spec']['id']:r for r in raw['rows']};rows=[]
    for spec in p['rows']:
        r=read(a.out/(spec['id']+'.json'));assert r['spec']==spec and r['config']['runId']==a.run_id and not r['config']['smoke'] and r['config']['planSha256']==digest(a.plan) and r['config']['modelSha256']==SHA
        assert set(r['policies'])==set(POLICIES) and all(r['counts'][k]['maxPly']<=6 and set(r['policies'][k])==set(map(str,LEVELS)) and all(m['move'] in refs[spec['id']]['moves'] for m in r['policies'][k].values()) for k in POLICIES);rows.append(r)
    assert len(rows)==48
    out={'schema':'fruitfx-stage12-assessment-v1','config':{'corpusManifestSha256':p['corpusManifestSha256'],'planSha256':digest(a.plan),'runId':a.run_id,'singleLocalSha256':SHA,'referenceRawSha256':digest(a.reference),'levels':LEVELS},'warning':'Panel interno distinto del brazo estricto fase 11, 48 posiciones. El sustituto material en jaque y haz selectivo son heurísticas. Auditoría incremental material, PST y actividad exacta, reutilización de estructura de peones sin cambios; demás módulos se recalculan. Conteos estructurales no son tiempos humanos ni ganancias de CPU verificadas. Coste de cada política es árbol completo hasta 6, no coste de ejecución individual por nivel.','splits':{}}
    for split in ('validation','test'):
        rr=[r for r in rows if r['spec']['split']==split];aun=Counter()
        for r in rr:aun.update(r['audit'])
        x={'positions':len(rr),'incrementalAudit':dict(aun),'policies':{}}
        for k in POLICIES:
            cc=Counter()
            for r in rr:cc.update({f:n for f,n in r['counts'][k].items() if f!='maxPly'})
            l={}
            for h in LEVELS:
                items=[loss_result(refs[r['spec']['id']],r['policies'][k][str(h)]) for r in rr];vs=[z['lossCp'] for z in items if z['lossCp'] is not None];pair=[]
                for r,z in zip(rr,items):
                    b=loss_result(refs[r['spec']['id']],r['policies']['static'][str(h)])['lossCp']
                    if z['lossCp'] is not None and b is not None:pair.append(z['lossCp']-b)
                rng=random.Random(SEED);boot=sorted(statistics.mean(rng.choices(pair,k=len(pair))) for _ in range(3000)) if pair else []
                l[str(h)]={'n':len(items),'top1':avg([z['top1'] for z in items]),'top3':avg([z['top3'] for z in items]),'lossCp':avg(vs),'lossCpN':len(vs),'lossOver100':avg([v>100 for v in vs]),'pairedDeltaVsStaticCp':avg(pair),'pairedCI95':[boot[75],boot[2924]] if boot else None}
            x['policies'][k]={'levels':l,'cost':dict(cc),'maxPly':max(r['counts'][k]['maxPly'] for r in rr)}
        out['splits'][split]=x
    write(a.publish,out);write(a.out/'raw.json',{'plan':p,'rows':rows});print('SUMMARY',out['splits'],flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['plan','evaluate','merge']);p.add_argument('--root',type=pathlib.Path,default=ROOT);p.add_argument('--reference',type=pathlib.Path,default=pathlib.Path('work/reference.json'));p.add_argument('--reference-plan',type=pathlib.Path,default=pathlib.Path('work/reference-plan.json'));p.add_argument('--previous-plan',type=pathlib.Path,default=pathlib.Path('work/previous-depth-plan.json'));p.add_argument('--plan',type=pathlib.Path,default=pathlib.Path('work/candidate-plan.json'));p.add_argument('--builds',type=pathlib.Path,default=pathlib.Path('work/stage9-build'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('work/candidate-results'));p.add_argument('--publish',type=pathlib.Path,default=pathlib.Path('assets/lmm/chess/fruit-lab-data/stage12/assessment.json'));p.add_argument('--split',choices=['validation','test'],default='validation');p.add_argument('--shard',type=int,choices=range(SHARDS),default=0);p.add_argument('--run-id',default='local');p.add_argument('--smoke',action='store_true');a=p.parse_args();{'plan':plan,'evaluate':execute,'merge':merge}[a.mode](a)
