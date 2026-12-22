# Fruit-FX fase 7 — buscar una evaluación mentalmente calculable

## Diagnóstico de las seis fases
- El control FX3 conserva el material 85/325/325/500/1000 + pareja 50, simplifica refugio del rey y algunos términos comunes; no se toca la búsqueda ni SEE. Contra Fruit 2.1 no se ha demostrado superioridad universal.
- Fase 5: compacta +6,7 Elo; las variantes de material clásico/ajustado y fase única no ofrecen una mejora de fuerza (material clásico −39,8, ajustado −10,9, únicas −100 y −135,4). La seguridad al 75% dio +26,3, pero al repetir en fase 6 obtuvo −26,2. No fijarla por selección retrospectiva.
- Fase 6: compacta +7,0, tres rangos −1,8, dos −15,8, CK −38,6, CK-3 −39,0, paquete+dos −65,0. Ninguno demuestra no inferioridad −10 Elo. Las combinaciones negativas no aíslan todas las interacciones. El MAE de búsqueda de paquete+tres (0,744 peones frente a 0,750 de FX3) no implica fuerza: −36,6 Elo. Separar ajuste de evaluación y rendimiento.
- El material clásico anterior cambió a la vez peón, menores y dama (900); no permite atribuir la pérdida a una pieza. La fase 7 ensaya cambios anidados, cuantizados a valores familiares. Las constantes internas de búsqueda y SEE no cambian.
- Las matrices compactas de fase 5 son geométricas, con solo seis coeficientes no nulos: avance P=5, centro N=10, esquina N=−45, centro Q=5 y rey −5 por distancia a última fila +20 en b1/g1. Alfil y torre no tienen PST, pero conservan movilidad y otras reglas. No significa que su ubicación sea irrelevante.

## Hipótesis congeladas
| Modelo | Cambio sobre FX3 |
|---|---|
| original | Fruit 2.1, control |
| fx3 | FX3, referencia |
| pst_compact | Repetir tabla compacta sin otros cambios |
| phase3 | Repetir tres rangos sin otros cambios |
| compact_phase3 | Interacción aislada: compacta + tres rangos |
| pst_linear | Compacta con centro C=min(f,7−f)+min(r,7−r)−4, penalización esquina avanzada N=50 |
| mat90 | Solo peón 90, resto igual |
| mat_quarter | Solo peón 100, resto igual; menores 3,25 |
| mat_round | P 100, N/B 300, R 500, Q 1000, pareja 50 |
| fixed_mid | Compacta; media fija (A+F)/2 en todas las posiciones (control diagnóstico, no fase única interna) |
| single_local | Una puntuación, PST compacta sin rey, rol local del rey, pasado condicionado |
| single_linear | Como single_local con pasado lineal, bonus de promoción segura y sin distancias de reyes |
| compact_nopat | Compacta sin patrones; aísla esa interacción sin alterar rey ni séptima |

Las dos variantes single usan el canal único de fase 5: material común, una PST, pesos fijos, penalizaciones de peones unificadas y contribuciones de segundo canal eliminadas. Mantienen detección de tablas, movilidad, patrones y las reglas locales de torres. El rey bajo amenaza (bandera original: adversario con dama y al menos otra pieza no peón) recibe refugio completo y −5 por fila avanzada +20 si b1/g1 desde su orientación; de lo contrario recibe 10*C de centralidad. La función de peón pasado local conserva la comprobación de promoción imparable (+800 al delta) y de camino libre (+60), con distancias del rey solo si el adversario tiene como máximo dos piezas además del rey. El modelo lineal modifica ese módulo: 10+15*(fila−2), bonificación de promoción imparable original y camino libre 10*(fila−2), sin distancias. El factor cuadrático de promoción imparable y reconocimiento de tablas no se eliminan. Fase material y campos legacy quedan en memoria por compatibilidad y diagnóstico; no interpolan la evaluación single. `fixed_mid` y tres rangos aún calculan dos canales internamente. No confundir estas tres clases.

## Protocolo preespecificado
1. Reproducir por hash los planes 2–6 y congelar hashes del corpus, controles, resultados previos, fit y código. Reconstruir de fuente Debian verificada y publicar fuentes GPL, binarios, metadatos y datos brutos en artefactos.
2. Construir un panel nuevo dentro del corpus: FEN4 disjuntas de entrenamiento y del anterior panel fijo, hasta cuatro posiciones por fase y partida y un mate de referencia, validación/test separados, 100k nodos. Nunca optimizar sobre esos resultados. No es un corpus externo ni nuevo conjunto independiente de partidas. Registrar MAE, RMSE, Pearson, signo, sesgo, mediana, mates, por fase, coincidencia de jugada y diferencia MAE con IC agrupado por partida.
3. Extraer 160 aperturas internas de 18 medias jugadas de IDs nunca disputados en los torneos anteriores (cualquier split), excluir FEN4 previas y prefijo final de etapa 6. Contra FX3, cada candidato juega 320 partidas emparejadas por apertura y color, 3.840 totales, 100 ms/jugada, máximo 320 medias jugadas adicionales, sin adjudicar por evaluación. Registrar W/D/L/no resueltas, Elo relativo, NPS, IC conservador con corrección por 12 hipótesis y margen de no inferioridad −10 Elo.
4. Decisión: priorizar no inferioridad del torneo, luego menor complejidad de fórmula y diagnóstico estático/búsqueda. La fuerza y los errores no se suman en un índice arbitrario. Si los intervalos son inconclusos, no declarar ganador ni eliminar una hipótesis solo por estimación puntual; confirmar 1–3 candidatas con más aperturas y controles más lentos. Las variantes single son hipótesis de recuperación, no sustitutos ya validados de FX3.
5. Preservar resultados de las fases anteriores y exponer la nueva fase en el laboratorio. Los metadatos distinguen número de canales de evaluación y regla de fase; la complejidad no equivale automáticamente a operaciones de CPU ni tiempo humano.

## Alcance posterior (no ejecutado en esta fase)
Para lograr una función usable por una persona: aislar movilidad, refugio, peones pasados y dobles/aislados; comparar reglas lineales de peones y movilidad solo después de validar el núcleo; medir tiempo y errores humanos con tareas de evaluación; confirmar fuerza a mayor tiempo y con posiciones externas. No cambiar búsqueda, tablas de transposición o parámetros tácticos hasta cerrar la evaluación.
