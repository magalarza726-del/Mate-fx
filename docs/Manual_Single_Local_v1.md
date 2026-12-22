# Single Local: pensar, calcular y decidir
## Manual de campo de MateFX · versión 1.0
**Objetivo:** aprender la función de evaluación congelada Single Local, usarla para comparar jugadas y construir un método de cálculo mental progresivo.

**Importante:** una evaluación no es una predicción de victoria ni sustituye las reglas del ajedrez. El manual enseña cómo aumentar la calidad de tus decisiones; no promete ganar contra cualquier rival. La formulación de Single Local es la del binario de fase 9. El protocolo humano es una propuesta de entrenamiento que debe validarse con jugadores reales. La fase 12 estudia sus nuevas estrategias; no se presupone que sean superiores.

### Qué vas a aprender
| Parte | Contenido |
|---|---|
| I | Convenciones, material y matrices de casillas. |
| II | Peones, actividad, rey, peones pasados y patrones. |
| III | Correcciones de finales y tabla de decisión. |
| IV | Cálculo incremental, selección y minimax. |
| V | Partida didáctica completa, ejercicios y hoja de cálculo mental. |
| Apéndice | Reglas excepcionales de finales y verificación técnica. |

**Versión reproducible:** Fruit 2.1 Fruit-FX single_local, artefacto stage9-build, ejecución 50971107665. SHA-256 del binario:
`b8959d61c50a19ea7052b60e4277348e4d1e5ab565462ab9c52b6789ca159bcb`

No lo confundas con SL6: Single Local conserva la movilidad de la dama (peso 2). No lo confundas con FX3: Single Local utiliza una puntuación única, no dos canales de apertura/final. Las reglas locales del rey y las correcciones de tablas sí dependen de la posición.

**Cómo usar este libro:** imprime o memoriza la ficha de referencia final. Primero practica con posiciones sin jaque; después calcula dos semijugadas, cuatro y finalmente seis. Utiliza el laboratorio después de la partida para comprobar tus errores. No consultes motores ni notas durante partidas donde esté prohibida la asistencia externa.

---

# 1 · Qué estamos calculando

Una unidad = un centipeón (cp). 100 cp = 1 unidad de peón en la escala de visualización, aunque un peón material de Single Local vale 85 cp. No mezcles la escala con la probabilidad de ganar.

Trabajaremos siempre desde blancas: suma blanca menos suma negra. E > 0 favorece blancas; E < 0 favorece negras. Para decidir con negras, maximiza -E o, de forma equivalente, minimiza E. El motor UCI comunica desde el jugador al turno; si juegan negras, invierte ese reporte para recuperar E.

## Ecuación exacta de posición (sin jaque)
**S = M + T + P + A + K + F + X**

| Símbolo | Significado | Qué calcular |
|---|---|---|
| M | Material | Piezas y pareja de alfiles |
| T | PST | Bonus de la casilla ocupada |
| P | Estructura de peones | Doblados, aislados, retrasados, candidatos |
| A | Actividad | Movilidad y bonos de torre/dama |
| K | Rey | Refugio y papel local |
| F | Pasados | Valor y posibilidad de avanzar |
| X | Patrones | Piezas atrapadas o bloqueadas |

Los términos están en cp y ya son diferencias blancas menos negras. Los parámetros UCI de material, actividad, seguridad, estructura y pasados deben ser 100 (factor 256/256). No hay bonus de turno extra en esta fórmula.

Calcula los multiplicadores mB y mN del capítulo 9. Si ambos son cero, E = 0 antes de actividad, rey, pasados y patrones. Si S > 0, E = trunc(S × mB/16). Si S < 0, E = trunc(S × mN/16). Si S = 0, E = 0. Finalmente limita E al intervalo [-29744, +29744]. Truncar significa quitar decimales hacia cero: trunc(-7,9) = -7. La cifra de diagnóstico «phase» se conserva en el código, pero no se usa para mezclar puntuaciones.

**Excepción de legalidad:** si hay mate, la victoria derrota cualquier número. Si hay tablas por reglas, registra 0 como resultado terminal. Si el jugador al turno está en jaque y aún puede responder, el adaptador original devuelve «skipped-check»: no inventes E, analiza evasiones legales o marca la rama no resuelta. El modo experimental de horizonte estricto utiliza material clásico como sustituto en ese caso, explícitamente separado de Single Local.

## Coordenadas inequívocas
Columna a–h = 0–7. Fila relativa r (1–8): para blancas es la fila real; para negras es 9 menos la fila real. La columna no se refleja. Distancia de rey D(s,t) = máximo(|diferencia columnas|, |diferencia filas|). Ej.: D(e2,g5)=3. Usa esa distancia, no la suma de desplazamientos.

---

# 2 · Material y matriz de posición
## Material M
| Pieza | Valor cp | Atajo mental |
|---|---:|---|
| Peón P | 85 | 0,85 |
| Caballo C | 325 | 3,25 |
| Alfil A | 325 | 3,25 |
| Torre T | 500 | 5,00 |
| Dama D | 1000 | 10,00 |
| Rey R | 0 | No se captura |
| Pareja de alfiles | +50 | Una vez por bando si tiene >=2 alfiles |

Cuenta por color. M = 85(PB-PN)+325(CB-CN)+325(AB-AN)+500(TB-TN)+1000(DB-DN)+50(I[AB>=2]-I[AN>=2]). Ejemplo: blancas C+A, negras T, sin otros desequilibrios ni parejas: 325+325-500=+150.

**Inicial:** cada bando 8×85+4×325+2×500+1000+50=4030; M=0. Rey no suma material. Para SEE, la rutina de intercambios del motor usa el peón clásico de 100, no 85 (ver capítulo 7).

## PST (tabla de casilla ocupada) T
El peón vale -10 en su fila relativa 2, -5 en 3, 0 en 4, +5 en 5, +10 en 6 y +15 en 7. Fórmula 5(r-4). Fila 1 = -15, fila 8 = +20, solo son entradas de tabla, no peones legales estacionarios. Alfil, torre y rey: **0 en TODAS las casillas**. El rey se valora aparte. Dama y caballo: aplica las tablas de la página siguiente a la fila relativa de cada pieza; resta el total negro.

Ejemplo Cg1→f3: -40→0. Delta T = +40. Un caballo negro g8→f6 tiene el mismo delta local, pero E cambia -40. Ejemplo de captura: blanco C f3 toma una dama negra que estaba en e5: M aumenta 1000; en T debes restar la vieja casilla del caballo, sumar la nueva y quitar la contribución negativa de la dama capturada.

A diferencia de Fruit 2.1 original, no hay matrices de apertura/final que interpolar. No agregues centralización inventada al alfil o a la torre: Single Local la representa mediante movilidad, y funciones de actividad de torre/dama.

---

# 3 · Tablas PST completas de consulta
Usa filas relativas. Para negras, si el caballo está en c6, consulta C c3: 0. Los números de la tabla se suman por bando; el resultado negro se resta.

## Caballo (C)
| r | a | b | c | d | e | f | g | h |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 8 | -105 | -40 | -30 | -20 | -20 | -30 | -40 | -105 |
| 7 | -40 | -20 | -10 | 0 | 0 | -10 | -20 | -40 |
| 6 | -30 | -10 | 0 | 10 | 10 | 0 | -10 | -30 |
| 5 | -20 | 0 | 10 | 20 | 20 | 10 | 0 | -20 |
| 4 | -20 | 0 | 10 | 20 | 20 | 10 | 0 | -20 |
| 3 | -30 | -10 | 0 | 10 | 10 | 0 | -10 | -30 |
| 2 | -40 | -20 | -10 | 0 | 0 | -10 | -20 | -40 |
| 1 | -60 | -40 | -30 | -20 | -20 | -30 | -40 | -60 |
## Dama (D)
| r | a | b | c | d | e | f | g | h |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 8 | -30 | -20 | -15 | -10 | -10 | -15 | -20 | -30 |
| 7 | -20 | -10 | -5 | 0 | 0 | -5 | -10 | -20 |
| 6 | -15 | -5 | 0 | 5 | 5 | 0 | -5 | -15 |
| 5 | -10 | 0 | 5 | 10 | 10 | 5 | 0 | -10 |
| 4 | -10 | 0 | 5 | 10 | 10 | 5 | 0 | -10 |
| 3 | -15 | -5 | 0 | 5 | 5 | 0 | -5 | -15 |
| 2 | -20 | -10 | -5 | 0 | 0 | -5 | -10 | -20 |
| 1 | -30 | -20 | -15 | -10 | -10 | -15 | -20 | -30 |

## Cómo memorizar
Para dama, las esquinas valen -30 y las cuatro centrales +10. Los bordes reflejan el patrón de simetría horizontal y vertical. Para caballo es similar, pero a8/h8 relativas valen -105, a1/h1 -60. Memoriza primero la fila 4 y luego las filas restantes; no sustituyas la tabla por otra fórmula si quieres reproducir el motor con exactitud.

**Chequeo inicial:** peones 8×(-10)=-80; caballos -40-40=-80; dama d1=-10; el resto 0. Total local -170 por color. T=0.

---

# 4 · Estructura de peones P
Para cada peón, en su propio marco de filas relativas, observa la columna propia f y las contiguas f-1/f+1 (ignora columnas fuera del tablero). Para los peones enemigos usa las filas convertidas al marco del peón analizado. Define L = conjunto de rangos de peones amigos en columnas vecinas. C = rangos de todos los peones (ambos colores) en su columna. E = rangos de peones enemigos en columnas vecinas. «Delante» significa r' > r; «detrás», r' < r; igual fila no es delante.

1. **Doblado:** aplica -15 si existe un amigo de la misma columna detrás. Penaliza al adelantado, no al atrasado. En tres doblados, los dos adelantados pagan -15 cada uno.
2. **Aislado:** L vacío. Si no hay ningún peón en C delante, el peón está «abierto» para esta regla: -20; si lo hay, -15.
3. **Retrasado:** no aislado, pero todos los amigos adyacentes están delante (L no contiene rango <=r). Excepción A: si hay amigo adyacente en r+1, y ni columna propia tiene peón en r+1 ni E contiene r+2, no es retrasado. Excepción B: si no hay amigo adyacente en r+1, r=2 y amigo adyacente en r+2, sin peón de C en r+2 ni enemigo adyacente en r+3, tampoco es retrasado. Si persiste retrasado: -15 abierto o -10 no abierto.
4. **Pasado:** no hay peón en C delante ni enemigo en E delante (el bonus se calcula en F, no aquí). Solo se cuenta el más adelantado de cada columna.
5. **Candidato a pasado:** abierto, no pasado; número de amigos adyacentes con rango <=r menos enemigos adyacentes con rango >r debe ser >=0. Además amigos adyacentes en r-1 menos enemigos adyacentes en r+1 debe ser >=0. Si se cumplen ambas, suma el bonus de la tabla. No se exige que sea captura legal.

| Fila relativa | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---:|---:|---:|---:|---:|---:|
| Bonus candidato | 10 | 10 | 17 | 31 | 52 | 80 |
| Factor Q (sobre 256) | 0 | 0 | 26 | 77 | 154 | 256 |

Doblado se acumula con aislado o retrasado. Aislado y retrasado son mutuamente excluyentes. Un candidato también puede acumular penalizaciones. No introduzcas bonus de peones conectados que no existen en la fuente. Suma todo por bando y resta negros.

## Ejemplo verificado: c3 y c4 doblados
FEN: `r3k2r/ppp2ppp/8/8/2P5/2P5/P4PPP/R3K2R w KQkq - 0 1`
Blancas a2, c3, c4, f2, g2, h2; negras a7, b7, c7, f7, g7, h7. a2=-15; c3=-15; c4=-15 aislado -15 doblado; los demás 0. Negro 0. P=-60. M=0, T=+15, A=K=F=X=0. E=-45 (m=16).

---

# 5 · Actividad A: cuenta las casillas
No cuentes movimientos legales completos. Es movilidad geométrica pseudo-legal: una pieza clavada conserva su movilidad geométrica. Incluye vacías y el primer enemigo alcanzado; excluye casilla propia ocupada, no atravieses ninguna pieza. Caballo salta sobre piezas. No cuentes movilidad de rey ni peones. Puedes calcular cada pieza con un recuento de rayos y la tabla.

| Pieza | Fórmula cp | Base | Peso |
|---|---|---:|---:|
| C | 4(n-4) | 4 | 4 |
| A | 5(n-6) | 6 | 5 |
| T | 3(n-7) | 7 | 3 |
| D | 2(n-13) | 13 | 2 |

Ej.: un alfil con 9 destinos geométricos vale 5(9-6)=15. Una dama completamente bloqueada vale 2(0-13)=-26. Un caballo de g1 inicial ve e2 (amiga, no cuenta), f3 y h3 (vacías). n=2; 4(2-4)=-8.

## Bonos extra por cada torre
Empieza con -10 (además de movilidad). Si no hay peones amigos en su columna, suma +10; si tampoco hay peones enemigos, suma +10 adicional. Queda: cerrada por peón amigo -10; semiabierta 0; abierta +10.

Si la torre está en columna sin peón amigo y su bando tiene >=1 dama y >=2 piezas C/A/T/D en total (incluyendo su dama), suma +10 si su columna coincide con la del rey contrario, +5 si es una columna contigua. Si no, 0. No importa que las piezas estén físicamente defendidas; es la condición MatKingFlag aplicada al rival.

## Séptima fila (torre y dama)
Si la pieza se encuentra en su fila relativa 7 y se cumple al menos una condición: (a) rey rival en la fila relativa 8 de esa pieza, o (b) existe al menos un peón enemigo en su propia fila relativa 2 (séptima desde la pieza); suma +30 por torre, +15 por dama. No duplica el bono si ambas condiciones son ciertas.

**Ejemplo inicial por color:** C: -8×2=-16; A: -30×2=-60; T: (-21-10)×2=-62; D: -26; total -164. A=0 por simetría. Después de e4, el alfil f1 abre cinco casillas (+25), la dama d1 cuatro (+8), y el caballo g1 gana e2 (+4). Total de actividad blanca -127, negra -164; A=+37.

**Actualización incremental:** si cambian ocupaciones de una columna, una diagonal o una fila, revisa las piezas deslizantes de ambos colores alineadas con esas casillas, incluso las bloqueadas (revisión conservadora). Revisa caballos con un salto hacia una casilla que cambió. Revisa torres/damas ante cambio de peones, reyes o indicador de amenaza. No reasignes movilidad legal, ni ignores aperturas de rayos enemigos.

---

# 6 · Rey K: refugio y papel local
Para cada rey, primero decide si existe amenaza material. La condición se activa si el **rival** tiene al menos una dama y al menos dos piezas no peón/no rey en total (C+A+T+D >=2). Dos damas cumplen; una dama sola no. Se decide de forma independiente por color, no por fase global.

## Caso A: amenaza activa
Papel local = -5(r-1), donde r es la fila relativa del rey. Si r=1 y su columna es b o g, suma +20. Rey blanco en g1: +20; en e2: -5. Esta es la contribución de papel local, no el refugio.

Refugio: para la columna del rey y cada vecina existente, busca el peón amigo más atrasado que esté en la misma fila relativa del rey o delante de él (menor rango >=r). Si no hay, usa rango 8 ficticio. Penalización p=36-(8-rango peón)^2. Tabla exacta:

| Rango del peón | 2 | 3 | 4 | 5 | 6 | 7 | Sin peón |
|---|---:|---:|---:|---:|---:|---:|---:|
| p | 0 | 11 | 20 | 27 | 32 | 35 | 36 |

Para un rey en columna central c: H = 2p(c)+p(c-1)+p(c+1). Si está en borde, omite la columna inexistente. Si H=0, sustituye por 11 (regla de última fila débil).

Calcula H0 del rey real. Si conserva derecho de enroque corto, calcula H en g1 relativa; si conserva largo, calcula H en **b1 relativa** (no c1: así está implementado). Usa los derechos históricos, aunque enrocar no sea legal ahora. Hmin = mínimo(H0 y alternativas con derecho). Resta trunc((H0+Hmin)/2). Resultado local A = papel local - penalización. Esto no mide ataques de piezas ni tormenta de peones; ambos bucles están desactivados.

## Caso B: amenaza inactiva
No calcules refugio. Con f=columna 0..7 y z=r-1, cf=min(f,7-f), cr=min(z,7-z). Papel local = 10(cf+cr-4). Ej.: rey d4 = +20; rey a1 = -40. Significa actividad central si el rival ya no tiene la combinación de amenaza. Un rey central puede seguir en peligro táctico: nunca ignores jaques.

K = valor local blanco - valor local negro. Ejemplo 1.e4: el refugio actual e1 pasa de 11 a 40 porque el peón e4 aporta 2×20; la alternativa g1 conserva 11. Penalización nueva=trunc(51/2)=25, antes 11. K=-14. Junto con T=10 y A=37 obtenemos +33 cp.

---

# 7 · Peones pasados F y cambios tácticos
Usa la definición de pasado del capítulo 4. De cada columna con al menos un pasado, valora solamente el peón propio más adelantado. Bonus base = 15. Define delta=90 (no es la puntuación final). Sigue este orden:

1. Si el defensor no tiene piezas C/A/T/D (solo rey y posibles peones) y el pasado es imparable o se cumple «rey escolta» de abajo, delta +=800. Si no se cumple esa condición completa, haz la prueba de «avance libre»; si cumple, delta +=60. No acumules +800 y +60.
2. Si el defensor tiene como máximo dos piezas C/A/T/D (excluye rey y peones), resta 5×D(rey atacante, casilla inmediatamente delante del peón) y suma 20×D(rey defensor, esa misma casilla).
3. F local = 15 + trunc((max(delta,0)×Q[r]+128)/256) con Q de capítulo 4. Si delta<=0, solo 15. Suma por bando y resta negras.

**Imparable:** ninguna pieza amiga no peón (incluido rey) en su columna delante. Si el peón está en r=2, avanza virtualmente una fila para el cálculo, como si pudiera jugar dos. d=8-r actualizado; si toca al rival, d+=1. Si D(rey rival, casilla promoción)>d, imparable. Es una heurística de la fuente, no la prueba legal de una victoria.

**Rey escolta:** D(rey propio, promoción)<=1 y D(rey propio, peón)<=1; además el rey no está en la misma columna o la columna no es a/h.

**Avance libre:** casilla inmediatamente delante vacía y evaluación de intercambio estático (SEE) de avanzar allí >=0. SEE usa P=100, C=A=325, T=500, D=1000, R=10000. Enumera por geometría atacantes y defensores de la casilla; después del avance, alterna recapturas de menor valor disponible, destapando rayos conforme salen atacantes. Cada lado puede parar si recapturar pierde: G(lado, víctima)=max(0, valor víctima - G(otro, nueva víctima)); si no hay atacante, G=0. Captura de rey termina como regla interna; un peón que recaptura en promoción se convierte en dama, añadiendo 900. Para reproducir la implementación en empates de atacantes hay que conservar el orden de listas del motor (último insertado entre iguales); a mano, si dos recapturas empatadas cambian el resultado, examina ambas y usa protección conservadora. SEE no verifica todos los jaques y clavadas. Ante incertidumbre, no otorgues +60 en modo práctico. Esto puede diferir del motor y queda señalado.

## Ejemplo verificado (blancas al turno)
`4k3/8/4P3/8/8/8/4K3/8 w - - 0 1`. Peón blanco e6, rey e2, negro e8. No es imparable/escoltado; e7 está atacada por rey negro y el avance pierde el peón (sin +60). D a e7: 5 y 1. delta=90-25+20=85. Q6=154. F=15+trunc((85×154+128)/256)=66. M=85, T=10, P=-20, A=0, K=10, X=0: S=151. mB=16, E=+151. No significa victoria forzada.

---

# 8 · Patrones X: reglas discretas
Calcula estas reglas para las blancas y repite las mismas condiciones reflejando solo filas para negras (r real → 9-r), invirtiendo colores. En la tabla se indica penalización local. Cada fila se aplica una vez; las filas con «o» no duplican si ambas se cumplen.

| Patrón blanco | Condición exacta | cp |
|---|---|---:|
| Alfil atrapado izquierda | A blanco a7 y P negro b6, o A blanco b8 y P negro c7 | -100 |
| Alfil atrapado derecha | A blanco h7 y P negro g6, o A blanco g8 y P negro f7 | -100 |
| Alfil atrapado a6 | A blanco a6 y P negro b5 | -50 |
| Alfil atrapado h6 | A blanco h6 y P negro g5 | -50 |
| Alfil c1 bloqueado | P blanco d2, cualquier pieza d3, A blanco c1 | -25 |
| Alfil f1 bloqueado | P blanco e2, cualquier pieza e3, A blanco f1 | -25 |
| Torre izquierda bloqueada | Rey blanco en c1 o b1 y torre blanca en a1, a2 o b1 | -25 |
| Torre derecha bloqueada | Rey blanco en f1 o g1 y torre blanca en h1, h2 o g1 | -25 |

No pongas una penalización genérica a cualquier alfil encerrado. Evalúa exactamente los patrones de la tabla. Por ejemplo, alfil negro en a2 y peón blanco b3: penalización negra -100; con perspectiva blanca X aumenta +100. En el motor los patrones son adicionales a la movilidad y pueden acumularse.

## Cómo calcular después de cambios
Si juegas c4, revisa si había un alfil bloqueado en c1 por d3. Si no cambia ninguna de las casillas que figuran en un patrón, su verdad no cambia. No hace falta recalcular todos; si la jugada altera varias casillas (enroque, captura al paso), verifica todas. Una simple pieza en d3 basta; no importa su color.

## Integración de módulos
En la práctica anota una línea de siete casillas: M | T | P | A | K | F | X. Escribe cada valor como diferencia blanca-negra. Si hay un patrón negativo negro, su efecto es positivo blanco. Suma S, aplica m/16 y verifica quién está al turno. Si la posición es terminal o en jaque no terminal, sigue la regla de legalidad antes de sumar.

---

# 9 · Multiplicadores de tablas (material)
Single Local conserva heurísticas de finales de Fruit. No sustituyen reglas legales ni bases de finales. Para el cálculo reproducible, trabaja para cada bando por separado. Define maj=2D+T, min=C+A, tot=2maj+min. Estos son conteos de piezas ponderadas, NO centipeones. El rey no se cuenta. Inicializa m=16.

## Bando sin peones (P=0): primera regla aplicable
| Condición | m |
|---|---:|
| tot=1 | 0 |
| tot=2 y dos caballos; rival tiene tot>0 o ningún peón | 0 |
| tot=2 y dos caballos; rival tot=0 y >=1 peón | 1 |
| tot=2 con dos alfiles y rival tot=1 de caballo | 8 |
| tot propio - tot rival <=1 y maj propio <=2 | 2 |
| Ninguna anterior | 16 |

## Bando con exactamente un peón (P=1)
Si el rival tiene al menos una pieza menor, simula que sacrifica una menor por el peón: reduce en 1 su tot. Si no tiene menores pero sí torre, reduce en 2 su tot. Si no cumple ninguna, no aplica ninguna regla de este bloque. Tras ese ajuste: si tot propio=1, m=4; o si tot propio=2 con dos caballos, m=4; de lo contrario, si tot propio - tot rival ajustado <=1 y maj propio<=2, m=8. Si no, m=16.

Si el bando tiene >=2 peones, m=16 por estas reglas de material. Haz también la evaluación para el rival. Caso especial de material exacto rey+dama vs rey+dama, o rey+torre vs rey+torre, ambos sin peones ni otras piezas: pone ambos m=0 (heurística, no reconoce todos los mates inmediatos). Comprueba primero si la posición es terminal o táctica.

## Alfiles de distinto color
Si ambos bandos tienen exactamente un alfil, sin C/T/D, y diferencia absoluta de peones <=2, y ambos alfiles están en casillas de color diferente, convierte cada m que siga igual a 16 en 8. Si ya tiene m inferior, déjalo. La regla se aplica después de los reconocedores del capítulo siguiente.

Ejemplo: S=+180 y mB=8, mN=16: E=90. S=-180 con los mismos m: E=-180. No uses el multiplicador del bando que está al turno: se usa el bando favorecido por el signo de S.

---

# 10 · Multiplicadores: geometría de finales
Antes de los recognizers específicos aplica a cada bando las reglas de la página anterior. Guarda sus resultados m_material. Ahora comprueba las siguientes condiciones con el tablero; empieza con esos mismos m.

**Columna única:** el bando tiene peones y todos ocupan una única columna; además no hay enemigo en una columna adyacente por delante de su peón propio más atrasado. Para la regla toma el peón propio más adelantado de esa columna. «Alfil del color correcto» significa que existe alfil propio en una casilla del mismo color que la casilla objetivo, aunque haya obstáculos.

- Solo rey, peones y alfiles propios; columna única de a/h; rey rival a distancia <=1 de promoción; ningún alfil propio del color de promoción: m=0.
- Solo rey, peones y como máximo un alfil propios; rival con alguna pieza no rey/no peón; columna única; rey rival misma columna por delante del peón; ningún alfil propio del color de la casilla del rey rival: m=1.
- Solo rey, caballo y exactamente un peón propios; rival tiene alguna pieza no rey/no peón; rey rival en misma columna delante del peón; peón en r<=6: m=1.

Después usa las reglas específicas del apéndice para los materiales exactos allí descritos; si una coincide, pon ambos m=1. Finalmente, m(c)=mínimo(m(c),m_material(c)), para no aumentar una penalización material ya más fuerte. Si ambos quedan 0, E=0 y el código ya no añade actividad/rey/pasados/patrones. Si no, aplica la regla de alfiles de distinto color y calcula E.

**Consejo de entrenamiento:** antes de usar heurísticas en finales pequeños, aprende las reglas reales de oposición, cuadrado del peón, promoción segura, ahogado y mates básicos. Una evaluación de cero de Fruit no certifica tablas; incluso una ventaja enorme no certifica victoria. En estudio fuera de competición, verifica finales pequeños con una base de finales cuando puedas.

## Ficha rápida de cálculo
| Pregunta | Acción |
|---|---|
| ¿La posición terminó? | Mate, tablas por reglas; no sumar S |
| ¿Está en jaque quien mueve? | Analizar evasiones, no aplicar estática |
| ¿Material muy reducido? | Aplicar reglas de m y apéndice |
| ¿Caso normal? | Generalmente m=16; comprobar |
| ¿S es positivo/negativo? | Multiplicador del bando favorecido |

La fase del código existe solo como diagnóstico. No utilices el número de piezas para escoger una segunda tabla de posición.

---

# 11 · Cálculo incremental: no empieces de cero
La fórmula exacta permite reutilizar cualquier término cuyo conjunto de dependencias no cambie. Conserva una hoja mental por módulos y actualiza deltas en lugar de volver a calcular totales. Matemáticamente S_nuevo = S_anterior + ΔM+ΔT+ΔP+ΔA+ΔK+ΔF+ΔX. E se recalcula después de los multiplicadores; sumar deltas directamente a E sería incorrecto si m cambia o hay clipping.

| Módulo | Cuándo recalcular |
|---|---|
| M | Captura, promoción; revisar pareja de alfiles cuando cambien sus cantidades. No cambia con jugada tranquila. |
| T | Quita la pieza de origen, añade la nueva en destino, quita capturada; enroque mueve dos, al paso captura fuera del destino. |
| P | Si cambió cualquier peón; si ningún peón cambió de casilla o desapareció, reutiliza P exacto. |
| A | Pieza movida/capturada/promovida y rayos o saltos afectados de ambos colores. Revisar extras de torre/dama si cambian peones, reyes o indicador de amenaza. |
| K | Rey movido, derechos de enroque, peones de refugio o amenaza material (incluida captura de dama); si todo idéntico, reutilizar. |
| F | Revisa pasados si cambian peones, bloqueos, atacantes/defensores, reyes, turno o material del defensor. Si dudas, recalcula todos. |
| X | Solo patrones que contienen alguna casilla cambiada. |
| m | Verifica tras cambios materiales o geométricos de finales; cambio de turno puede cambiar reconocedor. |

## Ejemplo completo: primera jugada e4
Antes: cada bando M=4030, T=-170, P=0, A=-164, K=-11, F=X=0. Diferencias cero, mB=mN=16, E=0.

Actualiza: ΔM=0; ΔT=0-(-10)=+10; ΔP=0 (ningún doblado, aislado, retrasado ni candidato); ΔA=+25 alfil f1, +8 dama d1, +4 caballo g1=+37; ΔK=-(25-11)=-14; ΔF=0; ΔX=0. S=10+37-14=33; E=+0,33 unidades de peón. Exacto, contrastado con el binario congelado.

**Cuidado:** no todo cambio es local geométricamente. Un peón que abandona una diagonal puede cambiar actividad enemiga lejos del movimiento, y un intercambio de dama puede desactivar el refugio completo del rival. Por seguridad recalcula módulos dinámicos si no tienes certeza de su invariancia. La fase 12 audita material, PST, actividad y reutilización de P; no presupone que el tiempo mental ahorrado sea el mismo porcentaje que las entradas omitidas.

---

# 12 · Rutina de decisión antes de cada jugada
## Paso 0. Estado y seguridad
Comprueba: material, reloj, turno, jaque, derechos de enroque y al paso, posibles tablas, amenazas inmediatas. Si estás en jaque, dedica las candidatas a evasiones legales (capturar atacante, bloquear si posible, mover rey). Si hay mate inmediato a favor, ejecútalo. Si hay mate inmediato en contra, la prioridad es impedirlo.

## Paso 1. Lista de jugadas candidatas
En entrenamiento reproducible, enumera las jugadas legales. Valora sus sucesoras con Single Local si no están en jaque. Para la fase experimental estricta, usa en jaque no terminal material clásico P=100/C=A=325/T=500/D=1000 sin resto de términos; márcalo como sustituto, NO como Single Local. Terminal mate/tabla prevalece. Ordena desde quien juega ahora. Si empatan, elige orden lexicográfico de UCI (origen-destino-promoción; e2e4 antes de g1f3). Es un desempate administrativo, no una preferencia ajedrecística.

En práctica mental, primero revisa jaques, capturas, promociones y amenazas al rey; también desarrolla piezas, defiende piezas sueltas, enroca si es seguro y mejora la peor pieza. No descartes automáticamente una jugada silenciosa. Con tiempo limitado, un precribado experimental es: ganancia material + ΔPST - peligro estimado +30 si jaque +10 si enroque; peligro=valor pieza movida si atacada sin defensa; si defendida, max(0, valor pieza - valor atacante más barato); si no atacada, 0. Valores Single Local; usa pseudoataques; mate primero. Ordena por dicho precribado y valora las 2k primeras con Single Local antes de retener k. La fase 12 compara esta política con orden estático y reserva forzante. Los resultados iniciales de la fase 12 se resumen en el apéndice E; todavía no hay validación humana.

| Nivel sugerido | Candidatas raíz k | Profundidad máxima | Candidatas internas |
|---|---:|---:|---:|
| Rápido | 2 | 2 semijugadas | 2 |
| Normal | 3 | 4 semijugadas | 2 |
| Profundo | 5 | 6 semijugadas | 2 |

Una semijugada es una acción de un solo bando. Seis=3 propias y 3 del rival. Si solo hay una legal, usa una. Si una rama termina en mate/tablas antes, no la alargues. En jaque en la frontera, el modo práctico debe marcarla no resuelta o estudiar una respuesta adicional (ya no es horizonte estricto). No mezcles números obtenidos con distintos criterios sin indicarlo.

---

# 13 · Cómo elegir mediante minimax
## Paso 2. Calcula contra la mejor defensa, no contra cooperación
Desde perspectiva blanca, muévete por el árbol: a blancas les toca máximo; a negras, mínimo. Evalúa las hojas en perspectiva blanca, mantén la misma perspectiva en todo el árbol. Si eres negro, invierte el criterio al escoger en raíz. Mate a favor tiene prioridad sobre cualquier E numérica; mate en contra es lo peor; si hay dos mates, elige el más corto a favor y aplaza el mate en contra. Tablas 0. En posiciones desconocidas marca «?» en lugar de producir una falsa precisión.

Ejemplo didáctico de valores en cp (no son resultados del motor):
| Candidata blanca | Respuesta rival 1 | Respuesta rival 2 | Peor resultado |
|---|---:|---:|---:|
| A | +120 | -80 | -80 |
| B | +50 | +25 | +25 |
| C | +160 | +10 | +10 |

El negro trata de minimizar. El blanco compara -80, +25, +10 y escoge B, aunque A o C puedan ganar mucho si el rival se equivoca. Es el principio de tomar la mejor decisión robusta. Continúa el mismo max/min en 4 o 6 semijugadas.

## Paso 3. Verificación táctica de la jugada elegida
1. Imagina la pieza en destino, origen vacante y capturadas eliminadas. ¿Tu rey sigue legal? ¿Dejaste un jaque descubierto contra ti? 2. Enumera jaques posibles del rival; ¿existe mate? 3. Revisa capturas forzadas: piezas sin protección, clavadas, rayos X, desviaciones/tenedores. 4. Revisa promociones y amenazas directas. Si aparece un recurso que faltó en tu lista, vuelve a escoger; no confíes en un resultado estático. La búsqueda normal de Fruit usa extensiones y quiescencia, por eso no equivale al cálculo estrictamente limitado a seis semijugadas.

## Paso 4. Convierte una ventaja real
Si vas por delante materialmente, reduce contraataques, cambia piezas cuando el final sea favorable, protege el rey y crea peones pasados; no cambies por cambiar. Si la posición favorece al rival, busca actividad, contrajuego o tablas verificables. En posiciones equilibradas evita forzar ataques sin base. No hay umbrales de victoria calibrados: puedes usar ±25 cp como zona de casi-equilibrio para estudio, no como probabilidad. Evalúa el plan completo después de cada respuesta real. Un +200 no significa dos peones exactos ni victoria garantizada.

---

# 14 · Ejemplo de selección con números reales
En la inicial, calculemos tres alternativas. Los resultados siguientes son trazas estáticas del binario congelado, perspectiva blanca.

| Jugada | M | T | P | A | K | F | X | E cp |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1.e4 | 0 | 10 | 0 | 37 | -14 | 0 | 0 | +33 |
| 1.d4 | 0 | 10 | 0 | 33 | -4 | 0 | 0 | +39 |
| 1.Cf3 | 0 | 40 | 0 | 15 | 0 | 0 | 0 | +55 |

Si miráramos solo una semijugada, elegiríamos Cf3 entre estas tres. Pero vamos a calcular dos respuestas para cada candidata, sin presuponer cooperación. El conjunto de alternativas es didáctico y no exhaustivo.

| Línea | T | A | K | E cp (M=P=F=X=0) |
|---|---:|---:|---:|---:|
| 1.e4 e5 | 0 | 0 | 0 | 0 |
| 1.e4 c5 | 0 | 31 | -14 | +17 |
| 1.d4 d5 | 0 | 0 | 0 | 0 |
| 1.d4 Cf6 | -30 | 18 | -4 | -16 |
| 1.Cf3 d5 | 30 | -18 | 4 | +16 |
| 1.Cf3 Cf6 | 0 | 0 | 0 | 0 |

Selecciona mínimos: e4=min(0,17)=0; d4=min(0,-16)=-16; Cf3=min(16,0)=0. En esta lista limitada e4 y Cf3 empatan. Con desempate UCI: e2e4 antes de g1f3. No significa que e4 sea la mejor apertura objetiva. Si se quieren comparar todas las candidatas, hay que analizar más respuestas.

**Observa qué aprendimos:** Cf3 tuvo mejor evaluación inicial (+55), pero al mirar las respuestas la ventaja de su línea bajó a 0. Este es el motivo por el que el cálculo de una respuesta rival aporta tanta calidad. Al evaluar hojas de dos semijugadas mantuvimos la perspectiva blanca, aunque el jugador al turno cambie.

En la página siguiente continuamos con una secuencia de mate didáctico (una trampa conocida; no se presenta como estrategia óptima ni como juego generado por Single Local). La victoria solo ocurre si el rival comete un error táctico.

---

# 15 · Una partida didáctica completa
**1.e4 e5 2.Ac4 Cc6 3.Dh5 Cf6?? 4.Dxf7#**. La notación española usa A alfil, C caballo, D dama, T torre y R rey. # es mate; ?? error grave. Es el mate del pastor en una variante común; sirve para comprobar por qué necesitamos la fase táctica. No intentes forzar esta trampa como repertorio: una defensa correcta la neutraliza.

| Posición | M | T | P | A | K | F | X | E cp |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Inicio | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1.e4 | 0 | 10 | 0 | 37 | -14 | 0 | 0 | +33 |
| 1...e5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2.Ac4 | 0 | 0 | 0 | 20 | 0 | 0 | 0 | +20 |
| 2...Cc6 | 0 | -40 | 0 | 5 | 0 | 0 | 0 | -35 |
| 3.Dh5 | 0 | -40 | 0 | 23 | 0 | 0 | 0 | -17 |
| 3...Cf6 | 0 | -80 | 0 | 18 | 0 | 0 | 0 | -62 |
| 4.Dxf7# | - | - | - | - | - | - | - | Mate |

Todos los estados no terminales de esa tabla tienen mB=mN=16. Veamos los deltas: e4 +33, e5 los cancela; Ac4 mejora actividad 20; Cc6 mejora PST negro 40 y actividad negra neta 15 (-55 para blancas); Dh5 mejora actividad blanca neta 18 sin cambiar PST de la dama (-10 en d1 y -10 en h5); Cf6 mejora PST negro 40 y actividad neta negra 5. La puntuación estática cae a -62 para blancas a pesar de que hay mate inmediato.

## En 3.Dh5, a negras les corresponde defender f7
| Alternativa negra | E inmediatamente después | Qué mirar |
|---|---:|---|
| 3...g6 | -34 | Ataca dama y bloquea la diagonal de h5 hacia f7. |
| 3...De7 | -8 | La dama negra protege f7. |
| 3...Cf6?? | -62 | Deja mate 4.Dxf7#. |

Solo con E, negras preferirían -62. Pero al calcular una respuesta blanca, Cf6 pierde de inmediato. g6 y De7 requieren análisis adicional, no se declaran mejores del tablero completo. La jugada de mate se reconoce por legalidad antes del cálculo: Dxf7+ ataca e8, el alfil c4 protege f7, el rey no puede capturar la dama ni huir; no se puede bloquear un jaque de dama a una casilla de distancia. Es mate, no «+1000 cp». El motor estático devuelve skipped-check en esa última posición; la regla del juego define victoria blanca.

**Lección:** usa Single Local tras revisar amenazas; no elijas una puntuación favorable si existe una refutación táctica. El cálculo de dos semijugadas (propia y respuesta) habría evitado la pérdida de negras al considerar Dxf7#.

---

# 16 · Entrenamiento, hoja de trabajo y comprobación
## Rutina propuesta de práctica individual
Semana 1: material + PST, diez posiciones sin jaque por día, comparar con trazas. Semana 2: añadir P y A, contar con cuidado. Semana 3: K, F, X y m; practicar ejemplos de finales. Semana 4: comparar 2 candidatas a dos semijugadas, registrar tiempo y errores. Semana 5: tres candidatas y cuatro semijugadas. Semana 6: cinco candidatas y seis semijugadas cuando la posición lo requiera. Es un programa sugerido, no un rendimiento garantizado.

| Fecha / FEN | Turno | M | T | P | A | K | F | X | m | E |
|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | |
| | | | | | | | | | | |
| | | | | | | | | | | |

| Candidata | Respuesta rival 1 | Respuesta rival 2 | Peor resultado | ¿Segura? |
|---|---|---|---|---|
| | | | | |
| | | | | |
| | | | | |

Anota tiempo total, si detectaste el mejor movimiento, pérdida de cp de la mejor referencia después de tu elección y motivo de error: fórmula, elección de candidatas, cálculo táctico, signo, o tiempo. Evalúa siempre la jugada elegida usando la misma referencia de Stockfish en comparación posterior, no confundir pérdida de decisión con error de E.

## Minidesafío
1. ¿Cuánto vale un caballo en d4 relativa con 6 casillas de movilidad? (PST+movilidad, sin material.) 2. ¿Qué cambia E al pasar un caballo blanco de g1 a f3 solo en T? 3. Una torre tiene n=10, columna sin peones amigos pero con enemigo, sin bono rey/7ª: ¿actividad local? 4. S=-90, mB=16, mN=4, ¿E? 5. Si con blancas A tiene peor respuesta -35 y B tiene peor respuesta +10, ¿qué jugada elegir?

**Soluciones:** 1. +20+4(6-4)=+28; 2. +40; 3. 3(10-7)+0=9; 4. trunc(-90×4/16)=-22; 5. B (siempre que no se haya omitido una refutación).

---

# Apéndice A · Reconocedores raros de finales I
Estas son reglas heurísticas exactas de la fuente, no tablas FIDE. Se aplican solo si coinciden exactamente los materiales señalados. Normaliza la posición: la parte con peón se llama blanca (si es negra, refleja filas e invierte turno); si el peón queda en e–h, refleja columnas a↔h, b↔g, c↔f, d↔e de TODAS las piezas. Las coordenadas de este apéndice ya están normalizadas. D es distancia de rey. «Turno blanco» se refiere al lado del peón. Si una prueba da verdadero, ambos m=1 (antes del mínimo con material); de lo contrario no cambia. Comprueba solo el reconocedor aplicable.

## R+P contra R+D (R aquí significa rey; D dama)
Solo peón en a7 o c7. Sea p promoción, d=4, k rey del peón, K rey defensor, q dama defensora.
- a7: si k=b7/b8 y turno blanco, d-=1. Si k=a8, o k=c7/c8 y q≠a8, solo se admite si turno blanco o q está en columna b. Cualquier otro k: falso. Si K está a distancia D(K,p)>d, verdadero.
- c7: si k=c8, d+=1 y si turno blanco d-=1. Si k=b7/b8, d-=1, suma 1 si dirección unitaria de q hacia peón coincide con vector peón→k (clavada geométrica); resta 1 si turno blanco. Si k=d7/d8, igual pero sin el primer -1. Si k=a7/a8 y q≠c8, admite solo turno blanco o q columna b, y d-=1. Si k=e7/e8 y q≠c8, admite solo turno blanco o q columna d. Otro k: falso. Verdadero si D(K,p)>d.

## Rey+peón contra rey+torre
Rey propio k, peón s, promoción p, rey rival K, torre t. Admite D(k,s)=1, o D=2 con diferencia de filas <=1 (en este segundo caso, si toca al defensor, la torre debe estar en columna intermedia entre rey y peón). Si no, falso. d=D(k,p)+D(s,p). Si k=p, d+=1. Si k está inmediatamente delante del peón: falso para peón a; otro peón d+=1. Si columna torre distinta de columna peón Y torre no está en fila 8, d-=1. Si juega el peón, d-=1. Verdadero si D(K,p)>d.

## Rey+peón contra rey+alfil
Para cada casilla estrictamente delante del peón, incluyendo promoción: verdadero si el alfil defensor ocupa esa casilla o la ataca geométricamente por diagonal sin que el rey defensor bloquee esa diagonal. La fuente comprueba el bloqueo por rey defensor en esta geometría de cuatro piezas. Si ninguna, falso.

---

# Apéndice B · Reconocedores raros de finales II
## Rey+peón contra rey+caballo
Examina todas las casillas directamente delante del peón hasta promoción inclusive. Si es peón de torre (a en marco normalizado), excluye la casilla de promoción. Si el caballo defensor ocupa o alcanza geométricamente alguna de esas casillas con salto, verdadero; si no, falso. No considera clavadas en esta prueba.

## Rey+caballo+peón contra rey
Verdadero solo si el peón está en a7 y D(rey rival,a8)<=1. Cualquier otro caso, falso.

## Rey+torre+peón contra rey+torre
Sea k rey del peón, t torre propia, s peón, K rey defensor, T torre defensora, p promoción.
- Si K=p: verdadero si columna de T es mayor (más a la derecha) que la columna del peón.
- Si K no está en p pero está en columna del peón delante de él: verdadero.
- Si t=p, s en fila 7, K=g7 o h7 y T en la columna del peón: si T está en fila <=3, verdadero cuando D(k,s)>1; si T fila >=4, verdadero cuando D(k,s)>2.
- En cualquier otro caso: falso. Las condiciones se evalúan en orden; si la primera aplica (K=p) pero no cumple columna, falso, no pases a la segunda.

## Rey+alfil+peón contra rey+alfil
Si alfiles del mismo color de casilla, falso. Si son de distinto color, aplica el mismo bloqueo directo/diagonal por el alfil defensor del caso rey+peón contra rey+alfil. Si bloquea alguna casilla del camino de promoción (incluida promoción), verdadero. Estas comprobaciones son aproximaciones de Fruit, no teoremas universales de tablas.

## Qué no debe memorizarse primero
Los reconocedores ocupan una fracción pequeña de las posiciones corrientes. Comienza dominando material, PST, movilidad, refugio y peones. Consulta este apéndice en estudio cuando aparezca el material exacto. Si hay otro peón o pieza adicional, no apliques un reconocedor de material exacto. En torneo, usa tu comprensión de finales, no una nota externa.

**Nota de precisión:** la rutina de SEE y determinados reconocedores se implementan mediante listas internas y geometría de tablero 0x88. Este manual especifica las operaciones humanas. En empates de recapturas SEE o posiciones raras, consulta el algoritmo del apéndice D y la fuente exacta del apéndice C para reproducir el motor. El método práctico conservador declara explícitamente esas ramas inciertas; no las puntúa con una certeza inventada.

---

# Apéndice C · Trazabilidad y ficha de memoria
## Referencia congelada
Fuente GPL de Fruit 2.1 y parches Fruit-FX Single Local; artefacto stage9-build, `sources.tar.gz/single_local/src/`: `material.cpp` (M y multiplicadores), `pst.cpp` (tablas), `pawn.cpp` (P y Q), `eval.cpp` (A,K,F,X, reconocedores), `see.cpp` y `value.h` (SEE), `protocol.cpp` (traza). La distribución y fuente correspondientes están en la ejecución de fase 9.

- Fase 9 y fuente: https://github.com/magalarza726-del/Mate-fx/actions/runs/50971107665
- Fase 10, selección estática: https://github.com/magalarza726-del/Mate-fx/actions/runs/51059588951
- Fase 11, profundidad de 1 a 6: https://github.com/magalarza726-del/Mate-fx/actions/runs/51063021831
- Nueva fase 12: scripts/fruitfx/STAGE12.md, stage12.py y single_local_ledger.py. Evalúa políticas e incremental; resultados verificados en el apéndice E.

Las cifras de los capítulos 2, 4, 6, 7, 11, 14 y 15 se verificaron con el binario congelado usando `fruitfxeval`, opciones al 100%, sin libro. La secuencia del mate del pastor es una demostración ajedrecística conocida, no prueba competitiva ni output de selección autónoma. La escala UCI se invirtió cuando correspondía para mostrar perspectiva blanca.

## Ficha de memoria (resumen)
| Componente | Regla central |
|---|---|
| Material | 85 / 325 / 325 / 500 / 1000 +50 pareja |
| PST | P=5(r-4), C y D tabla, A/T/R cero |
| Estructura | Doblado -15; aislado -15/-20; retrasado -10/-15; candidato 10..80 |
| Actividad | C4(n-4), A5(n-6), T3(n-7), D2(n-13), extras torre/dama |
| Rey | Amenaza: refugio + papel -5(r-1) y +20 en b/g fila 1. Sin amenaza: 10(cf+cr-4) |
| Pasado | 15 + Q×delta redondeado; delta 90, libre +60, imparable/escolta +800, distancias |
| Patrones | -100/-50 atrapado; -25 bloqueado |
| Final | S suma; multiplicar m/16 del favorecido; truncar; terminal antes de S |

**Antes de jugar:** jaques, capturas, amenazas → candidatas → mejor defensa rival → evalúa hojas → max/min → verifica táctica → juega → actualiza diferencias.

**Meta de investigación:** un modelo humano útil, no la falsa seguridad de una cifra exacta. Mantén la fórmula congelada mientras pruebas el método; cambia pesos solo en experimentos registrados con validación separada.


---

# Apéndice D · SEE: resolución exacta de empates
La recaptura de menor valor no significa que caballo y alfil sean intercambiables. Aunque ambos valen 325, el código ordena por tipo: de menor a mayor, P, C, A, T, D, R. Si empatan en tipo, prioriza el último insertado. Esta es la reproducción del orden del motor; no elige la captura tácticamente óptima entre todas las empatadas.

## Construye las listas
1. En una posición importada por FEN, enumera piezas no peón por color desde a1 hasta h8 (fila por fila). Ordénalas de mayor a menor tipo, conservando el orden de iguales. Si sigues la partida desde una posición anterior, al mover una pieza mantén su lugar original en la lista; al capturar, retírala; al promocionar, inserta la nueva pieza después de las iguales.
2. Para evaluar un movimiento de origen a destino, inicia dos listas vacías: atacantes del mover y defensores. Si el origen se encuentra en una línea recta o diagonal desde el destino, mira más allá del origen: ignora vacías; si la primera pieza puede atacar por esa línea (T/D ortogonal, A/D diagonal), insértala. En captura al paso, repite desde la casilla del peón capturado.
3. Construye primero la lista defensora: recorre su lista de piezas, incorpora cada pieza que alcance destino por geometría sin piezas interpuestas; incorpora después los peones que ataquen destino. Para blancas, examina primero la casilla una fila abajo y una columna a la derecha; para negras, una fila arriba y una columna a la derecha; luego la otra diagonal. Si no hay defensor, termina con la ganancia inicial. Construye después la lista atacante igual y retira la pieza que parte del origen.
4. Cada inserción ordena de mayor a menor tipo; si coincide tipo, coloca la recién insertada después de las anteriores. Se extrae por el final; por ello C antes que A y última pieza de igual tipo antes que las demás.

## Calcula el balance
5. Ganancia inicial = valor SEE de la pieza capturada (0 si no captura) + aumento de valor si promociona; captura al paso suma 100. El valor del ocupante inicial es el de la pieza movida (o la promovida si el movimiento lleva esa marca).
6. Desde el defensor alterna recapturas. Extrae última pieza de su lista; antes de calcular, descubre la primera pieza deslizante compatible por detrás de la casilla que abandona (paso 2) e insértala. Si no hay atacante, devuelve 0. Si se captura un rey, devuelve 10000 y termina. Si recaptura un peón en fila de promoción, suma 900 y pasa valor 1000 al nivel siguiente. Usa la recurrencia G del capítulo 7 con esos valores. Resta G(defensor, ocupante) de la ganancia inicial.
7. Para el bono de avance libre, el motor llama SEE con avance simple sin marca de promoción, incluso desde fila 7. No apliques el aumento de valor en ese avance inicial; sí en recapturas posteriores de peón que lleguen a fila de promoción. Avance libre significa casilla vacía y SEE >=0.

Este procedimiento emplea los rayos y ocupación de la posición original para descubrir piezas según se extraen de las listas, no revalida jaques ni legalidad de cada recaptura. En una partida real, verifica amenazas con reglas legales antes de confiar en SEE. La alternativa conservadora del capítulo 7 es preferible si no llevas registro de listas.

---

# Apéndice E · Primera prueba del método de candidatas
Fase 12, ejecución 51070476276 (22 de diciembre de 2026). Los 12 lotes y la publicación terminaron correctamente. Se mantuvo el mismo binario Single Local; se compararon tres formas de seleccionar candidatas antes de explorar hasta seis semijugadas. Panel de 48 posiciones distintas de la muestra estricta de fase 11 (24 validación y 24 prueba). Referencia Stockfish de fase 10.

## Resultados en el conjunto de prueba (24 posiciones)
Pérdida promedio en centipeones (menor es mejor), respecto a la mejor jugada de referencia de Stockfish. No equivale a un Elo ni a la evaluación final de la partida.
| Política | 2 semijugadas | 4 semijugadas | 6 semijugadas | Evaluaciones completas (total hasta 6) |
|---|---:|---:|---:|---:|
| Orden estático | 154,17 | 111,63 | 85,46 | 84279 |
| Reserva forzante | 136,50 | 92,71 | 57,79 | 82231 |
| Prefiltro económico | 58,38 | 57,13 | 49,29 | 13465 |

El prefiltro redujo 84,0% las llamadas completas frente al orden estático y su pérdida media fue menor en los tres horizontes de prueba. A dos semijugadas, la diferencia pareada fue -95,79 cp (IC 95%: -164,83 a -36,46); a cuatro, -54,50 cp (IC: -118,54 a -2,92); a seis, -36,17 cp (IC: -99,96 a +13,67). El intervalo a seis incluye cero; no demuestra superioridad concluyente. En validación, los intervalos de las diferencias del prefiltro incluyeron cero en los tres niveles.

## Cálculo incremental
Se verificaron 1389 sucesores legales entre validación y prueba; 1323 sin jaque fueron comparados con trazas nativas completas y las 66 posiciones en jaque se excluyeron de esa comparación. Para los tres componentes auditados, se conservaron las sumas exactas, reutilizando material, PST y piezas cuya actividad no cambia. Se verificaron 1047 reutilizaciones de la estructura de peones en las trazas cuando su colocación permaneció fija. Los conteos son de operaciones estructurales, no de segundos humanos ni de ahorro de CPU medido.

## Qué adoptar provisionalmente
Para estudiar a mano, comienza con el prefiltro y profundidad 2–4; amplía a 6 si hay táctica o si las opciones son similares. Conserva jaques, promociones y capturas prometedoras como candidatos de seguridad y verifica la mejor defensa. La fase 12 prueba un árbol selectivo con sustituto material al llegar a una posición no terminal en jaque, no un análisis exhaustivo ni un torneo. No prueba la capacidad humana de hacerlo ni garantiza fuerza de juego. Mantén abiertas alternativas hasta validar más posiciones y ensayos cronometrados con jugadores.

Fuente: https://github.com/magalarza726-del/Mate-fx/actions/runs/51070476276
Archivo de resultados: assets/lmm/chess/fruit-lab-data/stage12/assessment.json
