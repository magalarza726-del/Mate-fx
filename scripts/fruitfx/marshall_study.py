import sys, json, hashlib, pathlib, contextlib
import chess, chess.engine
from engine import Fruit
root=pathlib.Path(sys.argv[1])
sf=pathlib.Path(sys.argv[2]).resolve()
expected={'original':'9ea99213195508a2b78840f2104f097dbe59d21de59a634e89e64983afef383e','fx3':'8022e00f90c771d7857b163954893c3ca028853c8dba21fb4e275b79efafc891','sl6':'d1c604b82f3659810d02e63af06ffdaa5bbd32a306c80524753505aa29dafd98'}
moves='e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5 exd5 Nxd5 Nxe5 Nxe5 Rxe5 Nf6 Re1 Bd6 h3 Ng4 Qf3 Qh4 d4 Nxf2 Re2 Bg4 hxg4 Bh2+ Kf1 Bg3 Rxf2 Qh1+ Ke2 Bxf2 Bd2 Bh4 Qh3 Rae8+ Kd3 Qf1+ Kc2 Bf2 Qf3 Qg1 Bd5 c5 dxc5 Bxc5 b4 Bd6 a4 a5 axb5 axb4 Ra6 bxc3 Nxc3 Bb4 b6 Bxc3 Bxc3 h6 b7 Re3 Bxf7+'.split()
b=chess.Board()
rows=[]
with contextlib.ExitStack() as stack:
    engines={}
    for model, sha in expected.items():
        f=root/model/'src/fruit'
        assert hashlib.sha256(f.read_bytes()).hexdigest()==sha, model
        f.chmod(0o755)
        engines[model]=stack.enter_context(Fruit(f,timeout=60))
    stock=stack.enter_context(chess.engine.SimpleEngine.popen_uci(['node',str(sf)],timeout=60))
    stock.configure({k:v for k,v in [('Hash',64),('Threads',1),('Skill Level',20),('UCI_LimitStrength',False)] if k in stock.options})
    print('ENGINES',stock.id,{k:e.name for k,e in engines.items()},flush=True)
    for i in range(len(moves)+1):
        label='Inicio' if i==0 else str((i+1)//2)+('.' if i%2 else '...')+moves[i-1]
        if i: b.push_san(moves[i-1])
        s=stock.analyse(b,chess.engine.Limit(nodes=100000),game=object(),info=chess.engine.INFO_ALL)
        score=s['score'].white()
        bound='lowerbound' if s.get('lowerbound') else 'upperbound' if s.get('upperbound') else None
        if bound and not b.turn: bound='upperbound' if bound=='lowerbound' else 'lowerbound'
        row={'ply':i,'move':label,'fen':b.fen(),'stockfish':{'cp':score.score(),'mate':score.mate(),'nodes':s.get('nodes'),'depth':s.get('depth'),'bound':bound,'move':s['pv'][0].uci()}}
        for model,e in engines.items():
            row[model]=e.search(b,nodes=100000)
        rows.append(row)
        print('MARSHALL_ROW '+json.dumps(row,separators=(',',':')),flush=True)
pathlib.Path('work/marshall-study.json').write_text(json.dumps(rows,indent=2))
