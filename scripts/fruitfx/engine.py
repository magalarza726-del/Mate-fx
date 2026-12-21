"""Minimal, timeout-protected UCI adapter for Fruit-FX; does not depend on a GUI."""
import pathlib, queue, re, subprocess, threading, time
import chess

class Fruit:
    def __init__(self, binary, timeout=30):
        self.timeout=timeout
        self.p=subprocess.Popen([str(pathlib.Path(binary).resolve())],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,bufsize=1)
        self.q=queue.Queue()
        def reader():
            try:
                for line in self.p.stdout: self.q.put(line.strip())
            finally: self.q.put(None)
        threading.Thread(target=reader,daemon=True).start()
        self.send("uci");lines=self.until("uciok")
        self.name=next(x[8:] for x in lines if x.startswith("id name "))
        self.send("setoption name OwnBook value false")
        self.send("setoption name Hash value 64")
        self.send("setoption name Ponder value false")
        self.send("isready");self.until("readyok")
    def send(self,s):
        self.p.stdin.write(s+"\n");self.p.stdin.flush()
    def until(self,prefix):
        deadline=time.monotonic()+self.timeout;out=[]
        while True:
            left=deadline-time.monotonic()
            if left<=0: raise TimeoutError(f"{self.name if hasattr(self,'name') else 'Fruit'}: {prefix}, {out[-5:]}")
            try: line=self.q.get(timeout=left)
            except queue.Empty: raise TimeoutError(f"Waiting for {prefix}, {out[-5:]}") from None
            if line is None: raise RuntimeError(f"Engine exited: {out[-5:]}")
            out.append(line)
            if line.startswith(prefix): return out
    def position(self,b,reset=True):
        if reset: self.send("ucinewgame")
        # Preserve move history (repetition and 50-move rule).
        root=b.root();moves=" ".join(x.uci() for x in b.move_stack)
        self.send("position fen "+root.fen(en_passant="legal")+(" moves "+moves if moves else ""))
    def static(self,b,position=True):
        if position:self.position(b)
        self.send("fruitfxeval");lines=self.until("info string fxstatic ")
        score=lines[-1].split()[-1]; sign=1 if b.turn else -1
        terms={}
        phase=None;draw=None
        for l in lines:
            v=l.split()
            if l.startswith("info string fxterm "): terms[v[3]]=[int(v[4]),int(v[5])]
            if l.startswith("info string fxdraw "): draw=[int(v[3]),int(v[4])];phase=int(v[5])
        if score=="skipped-check":return {"cp":None,"phase":None,"terms":{},"reason":"in-check"}
        return {"cp":int(score)*sign,"phase":phase,"terms":terms,"draw":draw}
    def search(self,b,nodes=None,ms=None,position=True):
        if position:self.position(b)
        cmd=f"go nodes {nodes}" if nodes is not None else f"go movetime {ms}"
        self.send(cmd);lines=self.until("bestmove ")
        best=lines[-1].split()[1]; move=chess.Move.from_uci(best)
        if move not in b.legal_moves:raise ValueError(f"Illegal bestmove {best} at {b.fen()}")
        scores=[];actual=elapsed=None
        for l in lines:
            if not l.startswith("info "): continue
            nm=re.search(r"\bnodes (\d+)",l); tm=re.search(r"\btime (\d+)",l)
            if nm:actual=int(nm[1])
            if tm:elapsed=int(tm[1])
            m=re.search(r"\bdepth (\d+).*?\bscore (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?",l)
            if m:
                depth,kind,val,bound=m.groups();pv=l.split(" pv ",1)[-1].split() if " pv " in l else []
                if pv and pv[0]==best:scores.append((int(depth),kind,int(val),bound,pv))
        if not scores or actual is None:raise ValueError(f"Missing score/nodes: {lines[-10:]}")
        depth,kind,val,bound,pv=scores[-1]; sign=1 if b.turn else -1
        if bound and sign<0:bound="upperbound" if bound=="lowerbound" else "lowerbound"
        return {"cp":val*sign if kind=="cp" else None,"mate":val*sign if kind=="mate" else None,
                "depth":depth,"nodes":actual,"ms":elapsed,"move":best,"bound":bound,"pv":pv[:8],"budgetExceeded":nodes is not None and actual>nodes}
    def close(self):
        if self.p.poll() is None:
            try:self.send("quit");self.p.wait(timeout=3)
            except Exception:self.p.kill();self.p.wait()
        self.p.stdin.close();self.p.stdout.close()
    def __enter__(self):return self
    def __exit__(self,*_):self.close()
