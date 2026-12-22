# Fruit-FX fase 8 — Single Local × MAT90

## Evidencia de fase 7 y decisión
En 320 partidas por candidato a 100 ms, MAT90 +7,65 Elo (IC conservador −33,76 a +49,18); Single Local −17,55 (−67,05 a +31,57); Single Linear −55,09. Compacta −70,89 (−125,73 a −16,30), inferior al margen −10. El MAE de Single Local en prueba fue 0,701 peones (FX3 0,696); en finales 1,125 frente a 1,138. La fase única no es todavía no inferior: el avance respecto a las primeras únicas fue exploratorio, en diferentes torneos. MAT90 no es un ganador demostrado.

Se congelan las demás reglas y la búsqueda. Se prueban dos controles de tiempo y un diseño en pares que distingue el efecto de P=90 y de tres alternativas locales, evitando ajustar simultáneamente todos los pesos.

| Modelo | P (cp) | Cambio |
|---|---:|---|
| original | Fruit original | Control |
| fx3 | 85 | Referencia congelada |
| mat90 | 90 | Réplica de fase 7 |
| single_local | 85 | Réplica de fase 7 |
| single_mat90 | 90 | Single Local + MAT90 |
| single_guard | 85 | Ampliar amenaza local del rey |
| single_guard90 | 90 | Guard + MAT90 |
| single_pst | 85 | Restaurar PST de alfil y torre |
| single_pst90 | 90 | PST + MAT90 |
| single_passer | 85 | Pasado base 20..140 |
| single_passer90 | 90 | Passer + MAT90 |

- Guard: amenaza si el adversario tiene dama (incluso sola), o al menos una torre y otra pieza no peón además del rey. En ese caso conserva el refugio completo y la localización segura de Single Local; sin amenaza, la centralidad. No hay fase global. Se conserva la bandera original para el resto del motor.
- PST: únicamente alfil y torre recuperan la tabla geométrica de punto medio redondeada a 5 cp de fase 5. Se conservan las otras tablas compactas y rol local del rey. La complejidad crece ligeramente frente a Single Local; se prueba si recuperar información vale el coste.
- Passer: puntuación base del pasado aumenta de 15+90 por avance cuadrático a 20+120; se conservan comprobaciones de promoción imparable, camino libre y distancias limitadas. No se repite la variante lineal desfavorable.
- Cada variante single calcula un canal efectivo, sin interpolación. Los campos legacy se conservan por compatibilidad. Todos los materiales excepto P y toda la búsqueda/SEE quedan idénticos entre los pares.

## Protocolo
- Reconstrucción por hash de planes 2–7 y fuente Debian; nuevos candidatos definidos antes de observar resultados.
- 100 aperturas de 20 medias jugadas de IDs nunca usados anteriormente como aperturas de torneo; excluir FEN4 previas y prefijos de fase 7. Mismo corpus interno, no externo. Ambos colores a 100 y 200 ms, 400 partidas por candidato, 4.000 totales; máximo 320 semijugadas adicionales, sin adjudicación por puntuación.
- Reutilizar las 2.631 posiciones de fase 7 para medir MAE, RMSE, Pearson, signo, métricas estáticas y por fase bajo las mismas condiciones (100.000 nodos). Panel diagnóstico, no validación independiente. No se reajusta con él.
- Resultado principal: puntos y Elo relativos a FX3 agrupados por apertura (cuatro juegos), límites conservadores de no resueltas, IC corregidos por 10 candidatos. Margen de no inferioridad −10 Elo. Resultados por tiempo diagnósticos separados.
- Contrastes emparejados de diferencia de puntuación vs el mismo FX3, agrupados por apertura: efecto de MAT90 en cada familia y guard/PST/passer frente al Single Local correspondiente. Intervalos conservadores con corrección por 10 contrastes; no son enfrentamientos directos ni diferencias de Elo.
- No escoger automáticamente el máximo de 4.000 partidas. Si la evidencia es insuficiente, conservar FX3 como control de producción y seleccionar candidatas para confirmación a ritmos mayores con aperturas externas. Los datos brutos, código y binarios se guardan en Actions; el laboratorio publica solo resultados verificados.
