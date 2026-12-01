# Investigación de ajedrez en LMM
## Estado
La colección piloto contiene 13 partidas reales de OmegaZero, sin evaluaciones precalculadas ni títulos verificados. No se contabilizan como 1.000 partidas. El corpus completo se publica solo cuando se alcanzan las cuotas exactas 700 GM–GM y 300 IM/FM–IM/FM.

## Construcción
Obtener PGN con títulos WhiteTitle y BlackTitle verificables, licencia de redistribución y procedencia. Lichess (https://database.lichess.org/) ofrece PGN CC0. Para partidas OTB, comprobar títulos y ritmo antes de usar --otb. No inferir título por rating.

Clonar OmegaZero y fijar revisión `b4f9cfce0d3893dc76ef868c6d721d523a15acad`. Usar su archivo `public/engine/stockfish-18-lite-single.js` con el WASM vecino. Instalar `python -m pip install python-chess zstandard`. Ejecutar desde Mate-fx:

```bash
python scripts/build_chess_corpus.py --pgn partidas.pgn.zst \
  --engine node /ruta/OmegaZero/public/engine/stockfish-18-lite-single.js \
  --source https://database.lichess.org/ --license CC0-1.0 \
  --nodes 100000 --resume --bundle corpus.json
```

El preparador selecciona de forma reproducible, deduplica por secuencia de movimientos, limita apariciones por jugador, excluye variantes y partidas no terminadas, y guarda puntos de reanudación por partida. Registra la configuración, nombre del motor y hashes. Stockfish 18 nativo también es admitido, pero no debe mezclarse con Lite. Las posiciones terminales reciben score reglamentario; los mates se registran por separado. Se preserva el historial del juego para el análisis. El coste aproximado para 81.000 posiciones × 100.000 nodos es 8.100 millones de nodos.

Importar corpus.json desde Datos o publicar manifest.json y games/*.json bajo assets/lmm/chess/corpus/. No publicar selection.json ni duplicar el bundle. La muestra piloto es independiente.
## Uso y metodología
Menú > Proyectos de ejemplo > Ajedrez. Datos permite seleccionar, consultar PGN, evaluaciones, matrices y E-COM. Investigación ofrece búsqueda de propiedad, transformación matricial polinómica de grado <=3 o combinación de hasta tres términos multivariables, además de investigación clásica. El objetivo es Stockfish en peones desde blancas. Las diferencias de variables blancas/negras preservan perspectiva, excepto x13 (ya diferencia) y x20 (fase común). K/U/E son opcionales y E=K+U es redundante.
Se divide por partidas/estratos 70/15/15; se excluyen FEN compartidos entre conjuntos por cuatro primeros campos; no garantiza jugadores disjuntos. Los mates no se usan como centipeones artificiales. Búsqueda sobre muestras, métricas finales sobre conjuntos completos filtrados, sin usar test en la selección. Se informa cobertura. La complejidad inicial se mide por términos. Los modelos exportados requieren adaptador equivalente para OmegaZero; todavía no hay importador nativo en ese repositorio. No hay informe PDF específico ni simulaciones comparativas todavía.
Los motores proceden de OmegaZero y conservan sus licencias.

## Auditoría y piloto
`scripts/evaluate_chess_pilot.py` y el workflow `chess-pilot.yml` generan las 981 posiciones del piloto con Stockfish.js 18 Lite fijado a la revisión de OmegaZero, usando 12.000 nodos por posición. El artefacto pilot-evaluated.json debe publicarse bajo assets/lmm/chess/corpus/. No se mezcla con el corpus definitivo de 100.000 nodos. Si falta, se muestran únicamente PGN no evaluados. Las conclusiones de piloto son exploratorias.
La división usa semilla fija 28411 independiente de la semilla de búsqueda. Se comparan modelos con 0, media del entrenamiento y balance de material. El test se mantiene fuera de la selección, pero revisar repetidamente sus resultados puede sesgar decisiones humanas; reservar un corpus externo para confirmación. Último modelo persistido en IndexedDB por proyecto y origen; se puede proyectar sobre cualquier partida de ese corpus.

Las nueve matrices admiten modo firmado original o diferencia de propiedades de matrices separadas de blancas y negras (las contribuciones de cada bando son positivas, no se separan por el signo de la matriz neta). En transformación se aplica la misma F a ambos bandos y se calcula p(F(Aw))−p(F(Ab)). La interfaz informa si el modelo supera la referencia de validación; el conjunto de prueba no elige el modelo. El piloto evaluado se publicó desde la ejecución https://github.com/magalarza726-del/Mate-fx/actions/runs/46551742210.

## Ampliaciones
Constructor personalizado A = sum(w_i A_i), pesos entre -100 y 100, nueve matrices base; la receta se exporta con el modelo. PDF descargable con metodología, ecuación, métricas, gráfico y particiones. Evaluador portable valida JSON y escoge jugada legal por búsqueda de una semijugada; no ejecuta código del archivo.
## Corpus definitivo automatizado
El flujo chess-corpus.yml recopila PGN por la API oficial de Lichess y evalúa 20 lotes con 100.000 nodos por posición. Publica solo tras comprobar las cuotas y la uniformidad de las evaluaciones. Si Pages todavía sirve una copia anterior, LMM consulta el manifiesto del repositorio público y carga sus archivos de la misma ubicación. La adquisición y evaluación son trabajos de GitHub Actions; su éxito no se presume. La selección se basa en los títulos de las etiquetas de los PGN y no en Elo.
Arena de comparación: https://magalarza726-del.github.io/OmegaZero/lmm-arena.html . Importar el JSON generado por LMM; dos modelos o contra Stockfish, colores alternados y aperturas emparejadas. Límite de jugadas = no concluida, no tablas.

## Ajuste robusto y métricas por partida
MAE usa ajuste iterativo reponderado de mínimos cuadrados (aproximación a desviación absoluta mínima); RMSE conserva mínimos cuadrados. Los modelos repetidos exactos se contabilizan y no se reevalúan. Se añade la mediana de entrenamiento como referencia MAE y se reportan métricas macro por partida para evitar que partidas largas dominen la interpretación. El criterio de selección sigue siendo la métrica por posición en validación, más penalización de términos; las métricas macro son diagnósticas. No cambia el formato portable del modelo.

## Transición al corpus definitivo
Datos ofrece «Comprobar corpus actualizado». Al detectar un corpus distinto, invalida el catálogo piloto, las partidas en memoria y el modelo activo, sin eliminar el modelo guardado del piloto. Las investigaciones en ejecución deben detenerse antes de importar o refrescar. Los resultados guardados se vinculan a la identidad del corpus y del motor. Se verifican cuotas, ID, metadatos, longitud, FEN reproducidos y evaluaciones de cada partida. La ejecución definitiva original se mantiene intacta durante esta actualización.

## Barrido universal para cálculo mental
Investigación abre por defecto el barrido de combinaciones exactas (1 a 4 variables) para nueve construcciones matriciales, ambas perspectivas y E-COM. Cada combinación se ajusta una sola vez sobre todas las posiciones de entrenamiento utilizables, sin submuestreo, y se ordena por RMSE de validación. Se usan modelos lineales con y sin intercepto, coeficientes de mantisa 1/2/2.5/5 y potencias de diez, intercepto en cuartos; no se afirma encontrar el óptimo de funciones no lineales. Las combinaciones conocidas redundantes se registran como descartadas. Se calcula una opción mental de menor coste heurístico dentro del 5% del mejor RMSE por grupo y número de variables. El test solo se calcula para los finalistas seleccionados en validación. Las propiedades indefinidas predicen cero de forma explícita y se exige cobertura >=90% en entrenamiento y validación. CSV completo, JSON y PDF identifican variables y ecuaciones. El formato de barrido es independiente del formato portable v1 de Arena; el antiguo modo manual sigue disponible.

El workflow mental-sweep.yml permite ejecutar el barrido de referencia sobre el corpus oficial, en 19 grupos paralelos (9 matrices × 2 perspectivas + E-COM). Consolida únicamente los 19 grupos completos y verifica identidad del corpus, particiones, motor y 17.041 combinaciones. El botón «Cargar barrido de referencia» lo reconoce cuando se publique. El coste mental heurístico considera la obtención de variables y los coeficientes, no una prueba cronometrada de cálculo humano.

## Dos modos de investigación
Módulo conserva exactamente el objetivo original (RMSE de valores con signo, no |S|). Dirección usa primeras diferencias consecutivas en la misma partida y coeficientes lineales sin intercepto ajustados en entrenamiento. La escala ya está incorporada a los coeficientes, no se recalibra por partida. Error de forma = RMSE(ΔS−ΔF)/RMSE(ΔS); 0 perfecto, 1 referencia sin cambio. Se conserva el ranking por magnitud y el generador anterior. Los resultados se guardan por modo y corpus; los antiguos resultados se recuperan como Módulo. El informe de Dirección incluye coseno, Pearson, precisión direccional (zona estable ±0,10 peones), precisión en cambios no estables, estabilidad, cobertura y error de nivel secundario. El workflow separado mental-direction.yml publica mental-direction-3.json sin sobrescribir mental-sweep-3.json.

La investigación manual también admite ambos objetivos en sus tres modalidades (propiedad, transformación polinómica y E-COM, incluidas matrices ponderadas). En Dirección se ajusta la diferencia de las funciones no lineales entre extremos, sin constante, por RMSE; mantiene submuestreo para buscar y evaluación final de todas las transiciones. La investigación clásica por semijugada se conserva como herramienta de módulo. Las métricas manuales de signo usan signo exacto; el barrido universal usa zona estable de 0,10 peones. Los JSON de modelos estáticos siguen siendo portables.
