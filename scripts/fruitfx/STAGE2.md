# Fruit-FX fase 2: protocolo congelado

La fase 1 queda intacta. Las nuevas compilaciones comparten búsqueda, adaptador UCI, hash, opciones y fuente Fruit 2.1. No se ajustan parámetros con el conjunto de prueba.

| Motor | Base | Modificación |
|---|---|---|
| original | Original | Control |
| unified | Unified de fase 1 | Control experimental: seis pares de parámetros unidos |
| no_patterns | Exact | Omite evaluación de patrones especiales |
| unified_no_patterns | Unified | Omite patrones especiales |
| no_king | Exact | Omite llamada de seguridad del rey (conserva PST) |
| no_pawn_score | Exact | Omite suma de puntuación de estructura; conserva cálculo de información de peones para otros términos |
| lean | Unified | Omite patrones y suma de estructura de peones |

Evaluación: 100.000 nodos, mismas posiciones y perspectiva blanca. Hasta seis posiciones numéricas por fase material y partida, dos mates de referencia adicionales; FEN con primeros cuatro campos únicos, ninguna en entrenamiento y ninguna compartida entre validación/prueba. Se reutiliza corpus ya visto en fase 1, no es prueba externa. Métricas sobre soporte numérico común, mates separados, IC de diferencia de MAE mediante remuestreo por partida (exploratorios).

Torneo: 100 aperturas nuevas de seis medias jugadas, únicas y distintas al piloto, colores invertidos; 200 partidas por candidato (1200 en total), 100 ms/jugada, hasta 240 medias jugadas adicionales. Sin adjudicación por evaluación. Score y Elo relativo entre partidas terminadas, intervalo conservador con grupos de apertura, extremos para partidas no resueltas y corrección Bonferroni entre seis candidatos. Margen operativo de no inferioridad −10 Elo; si el intervalo no permite decidir, no se declara victoria ni conservación de fuerza. Velocidad de nodos observacional, dependiente de hardware y búsqueda. No equivale a Elo humano ni a rating absoluto.

Cada shard guarda resultados con hashes, plan y versión de compilación; los merges comprueban cobertura, posición y legalidad. Los informes independientes se publican en `assets/lmm/chess/fruit-lab-data/stage2/`; datos crudos y fuentes correspondientes GPL en artefactos de Actions durante 90 días.
