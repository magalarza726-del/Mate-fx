# Fase 16 — replicación FIDE multicéntrica y escalado temporal

**Objetivo preregistrado:** determinar si las estimaciones de ≈2350 en calibración de fase 15 son estables en otros eventos y si suben con presupuesto de búsqueda. Comparar las tres evaluaciones congeladas con búsqueda nativa, no las políticas mentales selectivas. No utilizar ratings CCRL como FIDE.

## Corpus y protocolo
Tres nuevos eventos clásicos, posteriores a la reforma FIDE 2024:
- [Olimpiada de Samarcanda 2026](https://theweekinchess.com/chessnews/events/46th-world-chess-olympiad-2026), abierta y femenina.
- [Europeo Individual 2025](https://theweekinchess.com/chessnews/events/25th-european-individual-championship-2025).
- [Reykjavik Open 2025](https://theweekinchess.com/chessnews/events/reykjavik-open-2025).

PGN públicos de TWIC; listas FIDE estándar mensuales oficiales (septiembre 2026, marzo y abril 2025). Todos los archivos fijados por SHA256 en el programa a partir de las descargas verificadas. Se exige nombre y rating exactos (normalización ortográfica) y FIDE ID cuando esté presente; se excluyen coincidencias ambiguas, fechas/eventos ajenos y partidas no estándar. Se conserva la división por FIDE ID de fase 15 para evitar fugas inter-fase, se excluyen todas sus raíces por FEN, se descartan partidas con oponentes de distinto split, se toma un solo bando por partida y hasta 2 raíces separadas por 8 plies a partir de ply 16. Máximo 5 partidas por jugador focal en todos los eventos. Cuotas por banda de 1400–2800: hasta 150 partidas Samarcanda, 40 Europeo, 35 Reykjavik (60/40 train/test por jugador, no se rellena si no existe cobertura). Meta máxima 1800 partidas/3600 raíces. Reportar denominadores reales.

## Brazos
Los mismos binarios fijados por SHA de Fruit 2.1, FX3, Single Local del laboratorio (sin modificaciones). Cada uno dispone de 100, 500, 1000 y 3000 ms; controles Stockfish 18 Lite profundidad nominal 6 y 10. Total 14 brazos. Mismas posiciones y hash reiniciado por nueva partida, un hilo cuando disponible, libro desactivado, orden de los brazos aleatorizado determinísticamente. Registrar nodos, profundidad, tiempo real y jugada. Los tiempos no equivalen a cálculo mental; dependen de hardware.

Referencia primaria: Stockfish 18 Lite fijado por SHA, MultiPV de todas las jugadas legales, profundidad 14 (antes 12), repetir una vez si falta cobertura o score exacto. Registrar fallos sin inventar resultados. Pérdida de expectativa WDL sf16 (proxy acotado, no probabilidad humana), pérdida cp cuando las dos puntuaciones son finitas, mejor jugada y mates omitidos. Misma referencia para todos, no es juego perfecto.

## Inferencia preregistrada
Panel principal **test pooled**; examinar train y cada evento por separado como sensibilidad. Replicar estimador pareado por banda, ponderación por jugador e isotónica decreciente del piloto; no extrapolar fuera de rango, bandas insuficientes excluidas, bootstrap por jugador y estados de no-cruce. También comparar pérdida WDL pareada entre FX3/SL y Fruit mismo tiempo, y cada presupuesto vs 100ms del mismo motor. Delta negativo favorece brazo frente al control. 1000 remuestreos por jugador focal, intervalos exploratorios no ajustados por comparaciones múltiples; oponentes repetidos y condiciones de un torneo pueden inducir dependencia. El rating equivalente de calidad no es rating FIDE oficial, ni prueba de que un humano memorice el método. Si la estimación difiere por evento/split o presupuesto, informar el rango y no promediar ciegamente.

40 lotes en GitHub Actions con puntos de control por raíz, test de humo real antes de distribuir y publicación únicamente tras verificar todas las filas. Fuente: [workflow](https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage16.yml).
