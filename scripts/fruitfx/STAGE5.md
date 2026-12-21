# Fruit-FX fase 5 — función de evaluación más sencilla

## Auditoría y preguntas
Las matrices PST de Fruit 2.1 se generan a partir de vectores de centralidad, avance, fila inicial, diagonales y refugio del rey. No se ajustan 768 parámetros arbitrarios. La fase 5 conserva FX3 congelado y prueba:

| Candidato | Pregunta |
|---|---|
| pst_round | ¿Basta redondear las tablas a múltiplos de 5 centipeones? |
| pst_fit | ¿Mejoran los coeficientes de geometría originales ajustados únicamente en entrenamiento? |
| pst_compact | ¿Una sola tabla por pieza y una base de 11 coeficientes geométricos (múltiplos de 5) conserva fuerza? |
| mat_classic | ¿Material clásico 100/300/300/500/900 + pareja de alfiles 50 es suficiente? |
| mat_fit | ¿Pesos de material calibrados y redondeados a 5 cp mejoran la referencia? |
| terms_fit | ¿Multiplicadores de peones, actividad, rey, pasados, patrones calibrados en cuartos mejoran? |
| single_mid | ¿Una sola fase con valores fijos medios y PST de punto medio funciona? |
| single_compact | ¿Una sola fase con PST compacta ajustada funciona? |
| no_openfile | ¿La puntuación de columnas abiertas y semiabiertas de torre es redundante? |
| no_seventh | ¿La puntuación torre/dama séptima fila es redundante? |
| no_patterns | ¿Los patrones especiales siguen siendo útiles en FX3? |

## Ajuste y reproducibilidad
- Ajuste robusto Huber-ridge anclado a la fórmula antigua; solo las 699 partidas del split entrenamiento. Muestra determinista FEN4 deduplicada, hasta tres posiciones por fase y partida; no jaque/terminal, |evaluación SF| ≤ 5 peones, multiplicadores de tablas 16. Reproduce matemáticamente PST/material de FX3 para cada posición antes de ajustar. La referencia es Stockfish **de búsqueda**, mientras se ajusta una puntuación **estática**; no constituye mejora demostrada.
- Matrices legacy: ajustar únicamente coeficientes originalmente activos; no añadir términos ni sobreajustar por casilla. Redondear entradas a 5 cp. Matriz compacta: centro común, avance, diagonal, trampa de caballo, posición del rey; un único vector de 11 coeficientes, varios pueden ser cero, cuantizados a 5 cp. Se exportan todos los valores.
- Material calibrado: pesos redondeados a 5 cp, rangos acotados; solo cambia **evaluación**, constantes tácticas de búsqueda/SEE se conservan como control.
- Fase única: una puntuación efectiva y una tabla por pieza, sin interpolación; se eliminan contribuciones del segundo canal (trazas verificadas). Se retienen campos legacy por compatibilidad de estructuras de búsqueda/cachés y fase para diagnóstico. Conserva reconocimiento de tablas, refugio y condiciones de peones pasados; usa pesos fijos intermedios. No se afirma que todos los costes internos de fase hayan desaparecido.
- Diagnóstico: 4.349 posiciones del panel interno anterior, 100.000 nodos, todos los motores en soporte numérico común; métricas estáticas y de búsqueda, intervalos por partida, comparación por fase material solo para diagnóstico, mates por separado. No se usa el panel para reajustar.
- Competencia: 80 aperturas de 14 medias jugadas de IDs de entrenamiento nunca usados en torneos anteriores, FEN4 distintos, excluyendo prefijos de fase 4. Cada modelo incluido Fruit 2.1 enfrenta a FX3 con colores invertidos, 160 partidas por candidato, 1.920 partidas, 100 ms por jugada. Límite 320 semijugadas, sin adjudicación por eval. Intervalos conservadores por apertura ajustados entre 12 comparaciones; cribado, no confirmación ni garantía de óptimo global.
- Resultados brutos, binarios y fuentes GPL se conservan durante 90 días en Actions. Publicación en stage5; no se modifica un resultado de fase anterior.
