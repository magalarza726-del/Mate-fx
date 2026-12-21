# Fruit 2.1 / Fruit-FX
Upstream: Fruit 2.1 (Fabien Letouzey, 2004–2005), Debian DFSG source archive,
`https://archive.debian.org/debian/pool/main/f/fruit/fruit_2.1.dfsg.orig.tar.gz`.
SHA-256: `9bf6364a15f697ed8f79757e9f0f4e149987ba33693e3b79f2a210a26b9edcc3`.
GPL v2 or later; see COPYING and upstream source headers/readme. The reproducible
patch/build program is `scripts/fruitfx/build.py`; full corresponding patched
sources are packaged with the GitHub Actions binary artifact.

All arms share the same node-limit and static trace adapter. "original" retains
the original evaluator, not a byte-identical 2005 executable. No opening book,
64 MB hash, one thread. The node-budget adapter uses last completed iteration
when stopped mid-search; a first completed depth may run past a tiny budget,
reported explicitly. Standard timed searches retain the original search logic.

- original: unchanged evaluation equations.
- exact: common non-pawn material plus bishop pair evaluated once, identical integer
  phase numerator rewritten as base plus difference (no parameter changes).
- unified: exact plus pawn 85/85, rook mobility 3/3, queen mobility 2/2,
  seventh-rank rook 30/30 and queen 15/15, doubled-pawn penalty 15/15.
  These are frozen exploratory weights, not trained or certified improvements.
Mate and terminal handling are distinct from numeric centipawns; static traces
skip checked roots (the original evaluator assumes not in check).
