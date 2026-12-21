# Fruit-FX fase 3: combinaciones de seguridad del rey

Cuatro variantes nuevas, con búsqueda, material, movilidad, estructura de peones y tablas de posición originales o Unified según corresponda. FX4 es Unified + No King + No Patterns.

| Motor | Base | Seguridad del rey | Patrones |
|---|---|---|---|
| original | Original | Original | Sí |
| unified | Unified fase 1 | Original | Sí |
| no_king | Exact fase 2 | Omite llamada dedicada | Sí |
| fx1 | Unified | Omite llamada dedicada | Sí |
| fx2 | Unified | Mitad del peso original (divisor 512, truncamiento entero) | Sí |
| fx3 | Unified | Refugio de peones y opciones de enroque; sin bucle de ataques de piezas ni tormenta de peones | Sí |
| fx4 | Unified | Omite llamada dedicada | No |

Las cuatro hipótesis están fijadas antes de evaluar. FX2 es un cambio de peso y no elimina el coste del cálculo. FX3 usa los interruptores constantes existentes en la fuente original, no introduce una heurística nueva. Los tres controles deben conservar los mismos hashes de fuentes que fase 2. Las trazas verifican las omisiones de FX1/FX4 y la mitad exacta (truncada) de FX2 respecto de Unified.

- Evaluación: se reproduce por hash el panel interno de fase 2 (4.349 posiciones, 300 partidas, 100.000 nodos), para comparar los motores en las mismas posiciones. No es una validación externa ni un conjunto nuevo.
- Torneo: 160 aperturas de diez medias jugadas extraídas de partidas de entrenamiento, con posición FEN4 única; se excluyen IDs y prefijos FEN4 de seis medias jugadas del piloto y fase 2. Cada una se juega en los dos colores con cada candidato contra el original, 320 partidas por candidato, 1.920 en total.
- Mismo tiempo de 100 ms por jugada y límite de 240 medias jugadas adicionales. Sin adjudicación por evaluación. Mismos criterios estadísticos que fase 2; intervalos de confianza conservadores ajustados por seis comparaciones, margen de no inferioridad exploratorio −10 Elo. La potencia estadística puede ser insuficiente.
- Se preservan datos y código de las fases anteriores. Datos individuales, partidas y compilaciones con fuentes GPL correspondientes se conservan como artefactos de Actions por 90 días. Los informes de fase 3 se publican por separado en el laboratorio web.
