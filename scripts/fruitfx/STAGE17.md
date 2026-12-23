# Fase 17 — importancia de módulos y matrices de Single Local

## Hipótesis y controles
Modelo congelado **Single Local fase 9** (binario SHA-256 b8959d61c50a19ea7052b60e4277348e4d1e5ab565462ab9c52b6789ca159bcb). Se usan su fuente GPL y ejecutable del artefacto stage9-build, ejecución 50971107665. No se cambia búsqueda, SEE, material de intercambio táctico, reglas de legalidad, reconocimiento de tablas, opciones UCI, libro ni otros coeficientes. Quitar material significa omitir su suma de evaluación, no las piezas ni sus valores de búsqueda. Quitar estructura de peones conserva la información de peones usada por los demás módulos. Quitar actividad incluye movilidad y bonos torre/dama; quitar rey incluye papel local y refugio. Quitar PST usa cero en las tablas correspondientes para ambas perspectivas. Los alfiles, torres y rey tienen PST 0 en esta versión; el papel local del rey sigue siendo un componente separado.

## Brazos
Siete módulos (M material, T PST total, P estructura, A actividad, K rey, F pasados, X patrones): 7 individuales + 21 pares.
Tres PST activas (peón, caballo, dama): 3 individuales + 3 pares de matrices + 18 pares matriz-módulo ajeno a T. Total **52** mutantes; no se cuentan tres pares redundantes T+submatriz. Control Single Local sin cambios. Los efectos de tableros distintos no se suman como si fueran una descomposición de varianza.

## Pesos de evaluación
Se recupera el plan congelado de fase 16 (3.116 posiciones humanas; 1.559 partidas de tres eventos), SHA b9c031987ebfd109f2fc7b27546abacbb98699e479070b50a268ed32978193f5, artefacto stage16-plan de ejecución 51209688091. Se reproduce historia y FEN. Se omiten posiciones en jaque/terminales y atajos de tablas sin traza completa; cada exclusión se cuenta. Se reconstruye independientemente cada PST y se verifica la suma contra la traza nativa. Medidas: media absoluta del término neto blanco-negro (cp), media firmada, RMS, frecuencia no nula, proporción normalizada separada de módulos y matrices, MAE/RMSE/sesgo/cambio de signo tras ablación simple y doble con multiplicadores de tablas preservados, interacción de MAE. Panel global, train/test, apertura/medio/final, evento. No se optimiza en esta muestra. Antes del torneo se exige verificar todos los mutantes reales contra el resultado analítico y la traza de cada módulo en una muestra determinista que cubre máximos absolutos de componentes y fases más 12 posiciones aleatorias. Se publica la distribución antes del torneo.

## Fuerza competitiva
- 80 aperturas de confirmación fase 9, ya estudiadas (no es un conjunto externo nuevo), verificadas por SHA del plan: 16 de cada familia ECO A–E, un código ECO completo por apertura. Selección determinista semilla 28438 sin consultar resultados previos.
- 160 partidas por mutante, ambos colores, 100 ms por jugada, Hash 64 MB, sin libro, cap 320 semijugadas adicionales sin adjudicación por evaluación. 8.320 partidas totales; 208 lotes (52 x 4); 20 en paralelo.
- Elo relativo a Single Local entre partidas resueltas, pérdida = -delta; límites para no resueltas y extremos sin extrapolación numérica, bootstrap pareado por apertura, IC95 exploratorio y conservador ajustado por 52 comparaciones. No se infiere Elo FIDE. Interacción exploratoria = pérdida del par menos suma de pérdidas individuales, no una ley aditiva.
- Presupuesto de cribado: 160 partidas por brazo; IC pueden ser amplios. No declarar equivalencia por medias puntuales. Si se quisiera adoptar un nuevo modelo, confirmar candidatos en aperturas nuevas a tiempos mayores con margen de no inferioridad explícito.
- Guardar resultados y fuentes de mutantes, planes y hashes 90 días en Actions; publicar solo tras replay legal, cobertura y procedencia. Los archivos de fuentes modificados eval.cpp/pst.cpp se combinan con fuente congelada del artefacto original.

Ejecución: https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage17.yml
