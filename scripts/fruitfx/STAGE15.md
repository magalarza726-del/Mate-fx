# Fase 15 — FIDE Calibration Lab: piloto preregistrado

El corpus anterior procede de Lichess: los ratings PGN son los de la plataforma, no FIDE. No se convierten a FIDE. No se modifica Single Local ni se entrena su función de evaluación.

## Datos
- Olimpiada de Budapest, septiembre 2024, secciones abierta y femenina (ritmo clásico 90 min + 30 min tras 40 jugadas + 30 s por jugada). PGN públicos de [TWIC](https://theweekinchess.com/chessnews/events/45th-world-chess-olympiad-2024).
- Lista oficial histórica estándar [FIDE septiembre 2024](https://ratings.fide.com/download/standard_sep24frl.zip). Dos nombres normalizados y ratings PGN deben coincidir exactamente con la lista; si se informa FIDE ID, debe concordar también. Nombres ambiguos, ratings faltantes, partidas ilegales/no estándar y fechas incorrectas se excluyen. No se supone que títulos ni Elo Lichess sean ratings FIDE.
- Semilla 28436. División determinista 60/40 por FIDE ID; se excluyen partidas cruzadas, sin solapamiento de jugadores ni partidas de ambos splits. Hasta 100 partidas por banda (60/40), 8 bandas 1400 a 2800, ±100 excepto límite inferior 1400. No rellenar artificialmente bandas escasas. Máximo cuatro partidas por jugador focal, un solo bando evaluado por partida, dos raíces distintas desde semijugada 16 con separación 8; equilibrio de fase en la medida posible. Se informa cobertura real. Meta piloto hasta 800 partidas, 1600 raíces; no confundir con meta posterior de 4000 partidas multicéntricas.
- Se auditan SHA256 de las fuentes, historial, FEN, legalidad y resultados. Los artefactos conservan plan y decisiones crudas; el informe agregado se publica solo si todos los lotes están completos.

## Brazos congelados (13)
- Fruit 2.1, FX3 y Single Local: una semijugada estática y UCI 100 ms (6 brazos). Para hojas en jaque, el mismo sustituto material de la fase 12; no se trata de Fruit estático puro en jaque.
- Single Local UCI nominal a profundidad 4 y 6 (quiescencia/extensiones posibles).
- Single Local con prefiltro y horizonte estricto 2/4/6 (políticas congeladas de fase 12, equivalencia h4 con fase 14 probada en smoke). Una ejecución calcula las tres salidas, no mide tiempo humano ni coste aislado por profundidad.
- Stockfish 18 Lite nominal a 4 y 6 (control de sensibilidad; mismo motor que referencia).
- Se evalúa la jugada del jugador real y las 13 decisiones sobre exactamente la misma raíz. Stockfish 18 Lite (JS/WASM fijados por SHA), un hilo, MultiPV de todas las jugadas legales a profundidad 12, comprobación completa y reintento. Referencia imperfecta, no juego óptimo. Fallos se informan con denominadores.

## Estimador
Inspirado en Regan y Haworth, [Intrinsic Chess Ratings (2011)](https://cdn.aaai.org/ojs/7951/7951-13-11479-1-2-20201228.pdf), y Zegners et al., [working paper 2020](https://www.econstor.eu/bitstream/10419/219159/1/cesifo1_wp8341.pdf). No se usa la ecuación ni los coeficientes IPR de 2013: requieren su propia calibración, escala y referencia.
- Métrica primaria por raíz: pérdida de expectativa WDL del motor de referencia (modelo sf16 de python-chess, misma posición y ply); mate se asigna a extremo 0/1; es una escala acotada de calidad, NO probabilidad humana de ganar. Secundarias: pérdida cp condicional a dos puntuaciones cp, coincidencia exacta de puntuación máxima, mate ganador omitido.
- Para cada banda y motor: diferencia pareada entre pérdida humana y pérdida del modelo, **positiva cuando el modelo es mejor**. Promedio por jugador focal; bandas con menos de 5 jugadores o 10 raíces no estiman cruces. PAVA decreciente ponderado por jugadores, cruce por cero interpolado con rating oficial medio (no centro de banda). No extrapolar: informar fuera de rango o indeterminado. Mostrar puntos crudos; remuestrear jugadores focales 1000 veces, informar estados de bootstrap e IC solo si todos los cruces son finitos (también intervalo condicional, identificado como tal). Oponentes compartidos y único torneo limitan la generalización.
- Estimación separada en train y test, sin optimizar modelos con ellas. No declara calibración universal ni Elo FIDE competitivo. La calidad de decisiones en posiciones observadas, el juego completo y el uso mental por un humano son objetivos distintos. Validación posterior: más eventos, más ratings bajos y altos, comparación a mayor profundidad de referencia y partidas con humanos reales.

[Workflow](https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage15.yml)
