# Fase 14 — Elo de Single Local + prefiltro económico + cuatro semijugadas
## Objetivo
Medir fuerza de juego con partidas completas, no convertir la pérdida centipeón de fase 13 en Elo. Candidato congelado: Single Local de fase 9 (SHA fijado), prefiltro y haz fase 12, resultado de horizonte 4 de fase 13. Implementación directa de cuatro semijugadas: mismo orden y desempate, raíz criba 10 y explora 3, interiores criban 4 y exploran 2; no se cambia el sustituto material en jaque. Pruebas de equivalencia exacta con el resultado nivel 4 del código fase 12 en dos aperturas, prefiltro y estático.

## Torneo preregistrado
100 aperturas de la reserva externa confirmatoria fase 9 (Lichess chess-openings, CC0, plan fijado por SHA), selección determinista semilla 28435 equilibrada por letra ECO. Las mismas aperturas se juegan en ambos colores contra cada rival, con libro deshabilitado. 200 partidas por enfrentamiento, 800 totales, 80 lotes de 10 partidas. No son aperturas creadas específicamente para favorecer al candidato.
- **static4**: misma evaluación Single Local y ancho de expansión, cuatro semijugadas estrictas, sin prefiltro. Aísla el cambio.
- **single_local_depth4**: Single Local binario, búsqueda UCI profundidad 4 nominal, que puede extenderse o usar quiescencia.
- **original_depth4**: Fruit 2.1 original, búsqueda UCI profundidad 4 nominal.
- **original_100ms**: Fruit 2.1 original, 100 ms por jugada; comparación con ritmo de torneo histórico, no control de tiempo igual.
No se adjudica por evaluación ni impone tiempo al candidato de profundidad fija; se registran tiempos, evaluaciones completas, nodos y semijugadas. Límite 360 semijugadas después de apertura, reglas de tablas reclamables habilitadas para ambos; sin resolución se marca censura, no tablas.

## Estadística
Elo relativo = 400 log10(p/(1-p)), p=(victorias+0.5 tablas)/partidas resueltas; si p=0 o 1 no hay estimador finito. Intervalo 95% bootstrap de 5.000 muestras por clúster ECO y límites de puntuación/Elo suponiendo que todas las no resueltas se pierden o ganan. Mostrar n, V/T/D, no resueltas, coste real por turno. Las partidas se reproducen legalmente y los resultados se verifican antes de publicar. Inferencia relativa al rival y reglas de búsqueda; no Elo FIDE ni CCRL, ni evidencia de rendimiento del jugador humano.

Resultados: https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage14.yml
