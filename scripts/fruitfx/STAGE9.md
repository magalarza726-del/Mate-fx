# Fruit-FX fase 9 — estudio extensivo de Single Local

## Objetivo y referencia congelada

Single Local es el modelo de estudio. En fase 8 obtuvo −0,87 Elo frente a FX3, IC conservador [−39,25,+38,37]. No se ha probado no inferioridad de −10 Elo. Single Local usa un canal, material 85/325/325/500/1000 y pareja de alfiles 50, PST compactas, rol local del rey, refugio, movilidad, estructura de peones, pasados y patrones. No cambiar búsqueda, SEE, material, matrices ni regla de amenaza. Los controles Fruit 2.1 y FX3 también se preservan.

## Seis hipótesis de simplificación, sin reajustar con Stockfish

| ID | Módulo | Cambio preciso |
|---|---|---|
| sl1 | movilidad | Peso 3 de caballo, alfil, torre y dama (antes 4/5/3/2). Conserva centro de movilidad por pieza. |
| sl2 | movilidad | Agrupar conteo centrado en pares, truncado hacia cero: (mob/2)*(2*peso). Sigue contando casillas, no se afirma reducción de operaciones reales. |
| sl3 | refugio | Tabla por distancia d=0..6: 35,35,30,30,20,10,0 centipeones (antes 36−d²). Mantiene columnas y posibilidad de enroque. |
| sl4 | pasado | Multiplicador según fila propia 2..7: 0,0,0,1,3,6,10 décimos; entero redondeado. Mantiene base 15, delta 90, promoción imparable, camino libre, distancias y valor de candidato. |
| sl5 | estructura | Doblado, aislado y retrasado, con/sin columna abierta: todos −15. Conserva detección y candidato. |
| sl6 | movilidad | Peso de movilidad de dama 0; conserva séptima fila y demás reglas. |

Los módulos de movilidad son mutuamente excluyentes, no se combinan entre sí. Se publican indicadores de complejidad (pesos de movilidad, grupos de conteo, regla de refugio y pasado, magnitudes de penalización); no equivalen a una medición del tiempo humano.

## Aperturas externas

Lichess chess-openings, commit 48a8c0e733facfdc9a3723fe882e51ec28014074, CC0-1.0, archivos a.tsv–e.tsv. Se reproducen legalmente los PGN desde la posición inicial, se recortan a un número par de 10–24 medias jugadas, se excluyen jaques, terminales, desequilibrio material absoluto >100 cp (valores guía 100/325/325/500/1000), FEN4 repetidas y toda FEN4 presente en las 1.000 partidas del corpus MateFX. No se usa un motor para elegir aperturas. Esto no garantiza igualdad estratégica; se emparejan colores. 1.063 posiciones elegibles verificadas localmente.
Se separan códigos ECO completos con asignación determinista estratificada A–E, cap 12 por ECO, y se extraen 300 aperturas en cribado (137 códigos ECO) y 350 en confirmación (171 códigos ECO). No se comparte código ECO ni FEN4 entre rondas. Son variantes teóricas relacionadas dentro de cada grupo; el bootstrap remuestrea ECO completo. El plan y archivos están fijados por SHA.

## Rondas y presupuesto

| Ronda | Comparaciones vs Single Local | Aperturas | Ritmos | Partidas |
|---|---:|---:|---|---:|
| Cribado | 8 = seis simplificaciones + FX3 + Fruit 2.1 | 300 | 100/200 ms | 9.600 |
| Confirmación | 5 = dos seleccionadas + combinación + FX3 + Fruit 2.1 | 350 | 250/500 ms | 7.000 |
| Total | | 650 | | 16.600 |

Cada apertura se juega con ambos colores en ambos ritmos, límite 320 medias jugadas adicionales, sin adjudicación de evaluación, se registran no resueltas. 12 lotes de torneo por comparación de cribado, 14 de confirmación; cada lote juega ambos ritmos. La referencia es **Single Local**, no FX3; Elo positivo favorece al candidato. Se estima alrededor de 9–10 horas de reloj con 20 procesos de torneo paralelos y rendimiento de fase 8 (4.000 juegos a 100/200 ms en 82 min); no es una garantía, depende de partidas, runner, colas y disponibilidad. No se programa una tercera ronda automática. También se evalúan los motores (9 y 6) en el panel fijo de 2.631 posiciones de fase 7 a 100k nodos, sin ajuste sobre el panel; MAE, RMSE, Pearson, signo, sesgo y por fase, estático/búsqueda, mates separados.

## Selección y criterio de decisión preespecificado

1. Referencia congelada y fuente Debian verificada. Binarios + fuentes y trazas de 1 canal; las aperturas y resultados se verifican mediante replay.
2. Cribado: IC conservador por ECO, corrección por 8 comparaciones y margen de no inferioridad −10 Elo. Seleccionar dos módulos distintos priorizando no clasificados inferiores, después Elo puntual y último desempate por ID. La selección no consulta la evaluación del panel ni las aperturas reservadas de confirmación. Si el cribado es inconcluso, la selección sigue siendo exploratoria.
3. Construir combinación exacta de los dos módulos seleccionados desde Single Local (solo si módulos distintos); conservar los binarios seleccionados desde cribado. La combinación es hipótesis experimental, no optimización validada.
4. Confirmación: nuevo conjunto ECO externo, 250/500 ms, IC conservador de familia ajustado por 5 comparaciones. Solo se declara no inferior si el límite inferior ≥ −10 Elo, o superior si > 0. Si no, no se reemplaza automáticamente el modelo. La relación Single Local/FX3 o Fruit se interpreta invirtiendo signos de sus IC frente a Single Local.
5. Publicar resultados separados por tiempo, comparación principal agrupada y diagnósticos; preservar toda etapa previa. Los datos brutos, planes y fuentes se guardan 90 días en Actions. En ausencia de no inferioridad, mantener Single Local como modelo de estudio y no afirmar equivalencia.
6. Pruebas humanas quedan pendientes: medir tiempo y error con una hoja de posiciones ciega, no inferir facilidad mental de NPS ni de los indicadores de complejidad.

Fuente del banco: https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074
