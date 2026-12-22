# Fruit-FX fase 6 — interacción de simplificaciones

Se congelan FX3, material 85/325/325/500/1000 + pareja 50, búsqueda y coeficientes publicados de fase 5. Sin recalibrar con el conjunto de prueba.

| Motor | Matriz compacta | Seguridad del rey 75% | Sin patrones | Sin séptima | Fase |
|---|---|---|---|---|---|
| original | No | No | No | No | Original |
| fx3 | No | No | No | No | Continua |
| pst_compact | Sí | No | No | No | Continua |
| terms_fit | No | Sí | No | No | Continua |
| ck | Sí | Sí | No | No | Continua |
| ck_nopat | Sí | Sí | Sí | No | Continua |
| ck_no7 | Sí | Sí | No | Sí | Continua |
| ck_both | Sí | Sí | Sí | Sí | Continua |
| k_both | No | Sí | Sí | Sí | Continua |
| phase2 | No | No | No | No | Dos rangos |
| phase3 | No | No | No | No | Tres rangos |
| combo_phase2 | Sí | Sí | Sí | Sí | Dos rangos |
| combo_phase3 | Sí | Sí | Sí | Sí | Tres rangos |

Con fase material original f∈[0,256] (0 apertura, 256 final):
- Dos rangos: usar directamente apertura si f<128, final en caso contrario.
- Tres rangos: apertura si f<64, media entera (A+F)/2 si 64≤f<192, final si f≥192.
- Se mantienen las dos contribuciones internas y los campos de caché; se sustituye solo la interpolación. La regla de dos rangos permite al jugador calcular una sola puntuación por posición, no equivale a tener una única tabla universal en todo el juego. Las trazas verifican las fórmulas discretas en posiciones sin reducción por tablas.

Cribado:
- Panel fijo 4.349 posiciones internas de 300 partidas, mismos 100k nodos, soporte numérico común y mates por separado. No se usa para reajustar. Mismas fórmulas de error/IC de fase 5.
- 100 aperturas de 16 medias jugadas (8 jugadas completas) procedentes de IDs de validación/prueba; ninguno de esos IDs se utilizó como apertura en los torneos previos. Se reproducen por hash los planes 2–5, se descartan FEN4 anteriores y prefijos de 14 medias jugadas de fase 5. No es un corpus externo.
- Cada candidato incluyendo Fruit 2.1 juega 200 partidas (ambos colores) contra FX3, 2.400 en total, 100 ms por jugada y cap de 320 medias jugadas adicionales. Sin adjudicación por eval; IC conservador con corrección de 12 comparaciones, no inferioridad −10 Elo. No se asume aditividad de Elo ni se declara un óptimo global.
- Datos, fuentes GPL, modelos y resultados verificables en Actions y laboratorio web. Fases anteriores intactas.
