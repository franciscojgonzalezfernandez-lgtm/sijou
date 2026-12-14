# F-028 — Plan técnico

Estado: Aprobado (14-12-2026), con una primavera más colorida.

## Resumen técnico
El motor de F-027 no cambia de forma: viento, carga diferida, pausa con la pestaña oculta y guarda de movimiento reducido siguen igual. Lo que hoy está fijo (hojas de olivo) pasa a ser un **motivo** elegible, y la elección se lee en el servidor.

1. **Ajuste en Configuración:** campo `season` (select) en el global `settings`, pestaña nueva «Apariencia». Valores: `auto`, `autumn` (por defecto), `winter`, `spring`, `summer`, `off`.
2. **Lógica pura** en `src/domain/season/`: de la opción guardada y la fecha a la estación que se muestra (o ninguna), y los segundos hasta el siguiente cambio del calendario.
3. **Lectura en servidor** `getSeason()` con `"use cache"`: etiqueta `SETTINGS_TAG` (se invalida al guardar, CA-2) y, en `auto`, `cacheLife(timedCacheLife(segundos))` hasta la próxima medianoche de cambio, el mismo patrón que la barra de avisos de F-024 (CA-4).
4. **Isla `Breeze`** recibe `season` como prop. Si es `null` (Sin animación) no se monta (CA-5). Si no, importa solo el motivo de esa estación junto al motor (CA-7).
5. **Decoración del pie** `FooterDrift`: Server Component con un SVG quieto, generado con una semilla fija, sobre el borde superior del pie (CA-6). Sin JavaScript.

## Modelo de datos
| Cambio | Detalle |
|---|---|
| `settings.season` | `select`, `required`, `defaultValue: "autumn"`, opciones en español. En Postgres crea un `enum`: migración nueva con `payload migrate:create` |
| `Settings` (dominio) | + `season: SeasonSetting`; `resolveSettings` devuelve `autumn` si falta o es desconocido |

## Rutas, acciones y contratos
Ninguno nuevo. Todas las páginas que usan `PageShell` muestran la estación.

## Lógica de dominio (`src/domain/season/season.ts`)
| Función | Qué hace |
|---|---|
| `type SeasonSetting = "auto" \| Season \| "off"` y `type Season = "autumn" \| "winter" \| "spring" \| "summer"` | Tipos |
| `calendarSeason(now: Date): Season` | Fecha civil en `Europe/Zurich` (con `Intl.DateTimeFormat`) → estación según 21-mar, 21-jun, 23-sep, 21-dic |
| `nextSeasonChange(now: Date): Date` | Instante UTC de la próxima medianoche suiza de cambio (tiene en cuenta el horario de verano) |
| `shownSeason(setting, now): Season \| null` | `off` → `null`; `auto` → `calendarSeason`; resto, tal cual |
| `seasonCacheSeconds(setting, now)` | `auto` → segundos hasta `nextSeasonChange`; resto → `null` (caché `max`) |

Los parámetros de movimiento de cada motivo también son datos puros, en `src/domain/breeze/motifs.ts`: velocidad de caída (negativa en verano: sube), giro, vaivén, número de colores. `stepLeaf` se generaliza a `stepParticle(p, motif, …)`; la reaparición se hace arriba o abajo según el sentido. Otoño conserva exactamente los valores actuales.

## Componentes de interfaz
| Pieza | Tipo | Notas |
|---|---|---|
| `src/lib/season.ts` `getSeason()` | Servidor, `"use cache"` | Lee `getSettings()`, aplica `shownSeason` y la caché temporizada en `auto` |
| `src/components/shell/season-layer.tsx` | Server Component asíncrono | Dentro de `<Suspense fallback={null}>` en `PageShell` (como `AnnouncementBar`); renderiza `<Breeze season>` o nada |
| `src/components/breeze/breeze.tsx` | Isla `"use client"` (existente) | + prop `season`; `data-season` en el lienzo para las pruebas. Al cargar: `import("./engine")` y el motivo de un mapa explícito de cargadores (`{ autumn: () => import("./motifs/autumn"), … }`) para que cada motivo sea un chunk propio |
| `src/components/breeze/motifs/{autumn,winter,spring,summer}.ts` | Chunks dinámicos | Colores y `draw(ctx, particle)`: hoja (actual), copo (círculo + 3 trazos en los grandes), flor de cinco pétalos y pétalo suelto en rosa, coral, lavanda, amarillo y crema, con hojas verdes, mota de luz con halo |
| `src/components/breeze/engine.ts` | Chunk dinámico (existente) | `startBreeze(canvas, motif)`: el dibujo y los parámetros vienen del motivo. La rama del hero sigue meciéndose igual (CA-8) |
| `src/components/shell/footer-drift.tsx` | Server Component | SVG `aria-hidden`, `pointer-events: none`, `position: absolute` sobre el borde superior del pie, altura fija (≈ 20 px) reservada con `padding-top` del pie: sin CLS y sin tapar texto. `preserveAspectRatio="none"` en la capa de nieve; hojas y pétalos repetidos con `<use>` a lo largo del ancho. Nada en verano ni en Sin animación |
| `src/components/site-footer.tsx` | Server Component (existente) | `relative` y monta `FooterDrift` con la estación de `getSeason()` |

**Por qué no hay islas nuevas (constitución IX):** la decoración del pie es HTML/SVG del servidor. La única isla sigue siendo `Breeze`, que ya existía; solo recibe una prop.

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- [x] **I. Lighthouse.** Isla igual (< 1 kB). Motor ≈ 2 kB + un motivo ≈ 0,5 kB, descargados después de `load` y solo el de la estación. Mismo tope de partículas (9/16). Decoración del pie: SVG en línea < 2 kB, con altura reservada (CLS 0). Lighthouse CI en todas las plantillas; además se mide a mano la portada con Invierno (el motivo más caro de dibujar).
- [x] **II. Accesibilidad AA.** Lienzo y decoración `aria-hidden`, sin foco ni clics; nada en movimiento con movimiento reducido; la decoración del pie es quieta y nunca queda bajo texto. axe en las E2E con cada estación.
- [x] **III. SEO e i18n.** No hay textos nuevos para la tienda. Las etiquetas del panel van en español, como el resto de `Settings`.
- [x] **IV. Integridad del dominio.** No aplica.
- [x] **V. Pruebas.** Vitest al 100 % de ramas en `src/domain/season` y en los motivos; Playwright por CA en los 3 dispositivos con axe. Las E2E que cambian `settings` usan `withLock("settings")` (como `settings-audit.spec.ts`) y dejan el valor como estaba.
- [x] **VI. Seguridad y privacidad.** Sin datos nuevos; el ajuste solo lo cambia un usuario del panel (acceso existente de `Settings`).
- [x] **VII. Simplicidad.** Sin dependencias; fechas fijas en lugar de equinoccios astronómicos; reutiliza `timedCacheLife`.
- [x] **IX. Servidor primero.** La estación se resuelve en el servidor y se cachea; el navegador no pide datos.

## Riesgos y alternativas
| Riesgo | Gravedad | Mitigación |
|---|---|---|
| Rendimiento en móvil con Invierno | Media | Mismo tope de partículas; copos simples (círculo) en los pequeños; Lighthouse CI con Invierno activo en el preview |
| La estación automática no cambia a tiempo (caché) | Media | Caché temporizada hasta la medianoche de cambio (como F-024); pruebas unitarias de `nextSeasonChange` con horario de verano |
| Decoración del pie tapa texto o crea scroll horizontal a 360 px | Media | Altura reservada con `padding-top`; SVG con `width: 100%` y `overflow: hidden`; E2E sin scroll horizontal y axe |
| Regresión en Otoño | Baja | Mismos parámetros y colores; las E2E de F-027 siguen pasando con el valor por defecto |
| Migración del `enum` en producción | Baja | Columna con valor por defecto `autumn`: las filas existentes quedan en Otoño |

**Alternativas descartadas:** decidir la estación en el navegador por su reloj (rompe el servidor primero y daría estaciones distintas según el dispositivo); acumular de verdad las partículas que caen sobre el pie (necesita conocer la posición del pie en cada fotograma y no se vería con movimiento reducido).
