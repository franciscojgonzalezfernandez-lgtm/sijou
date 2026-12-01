# F-027 — Plan técnico

Estado: Aprobado (30-11-2026).

## Resumen técnico
Tres piezas, de más barata a más cara:

1. **CSS puro** para todo lo que se puede: el dibujo de la rama del hero, las sombras de hojas y la aparición de las tarjetas. La aparición usa animaciones ligadas al scroll (`animation-timeline: view()`), sin JavaScript; donde el navegador no las soporta, no pasa nada.
2. **Una isla de cliente mínima**, `Breeze`, en `PageShell`: pinta un `<canvas>` fijo detrás del contenido y, cuando la página ha cargado y el navegador está libre (`load` + `requestIdleCallback`), importa el motor con `import()`.
3. **El motor** (`engine.ts`, chunk aparte): bucle de `requestAnimationFrame` que dibuja las hojas y mece la rama del hero con el mismo viento. La física es pura y está en `src/domain/breeze/` para probarla.

## Modelo de datos
Ninguno.

## Rutas, acciones y contratos
Ninguno nuevo. La portada (`/[locale]`) cambia su contenido.

## Componentes de interfaz
| Pieza | Tipo | Notas |
|---|---|---|
| `src/domain/breeze/breeze.ts` | Lógica pura | `createWind`, `stepWind`, `leafCount`, `spawnLeaf`, `stepLeaf`, `shouldAnimate` |
| `src/components/breeze/breeze.tsx` | Isla `"use client"` | `<canvas aria-hidden>` con `pointer-events: none` y `z-index: -1`; `data-state` (`off`/`running`) y `data-leaves` para las pruebas. Escucha cambios de movimiento reducido (CA-5) |
| `src/components/breeze/engine.ts` | Chunk dinámico | Lienzo a ≤ 2× (DPR), redimensiona, pausa con `visibilitychange`, mece `[data-breeze-sway]` y sus `[data-breeze-leaf]` |
| `src/components/home/hero.tsx` | Server Component | Textos de `Home.*`, rama con la geometría de `sprig.ts`, sombras de hojas |
| `globals.css` | CSS | `breeze-draw`, `breeze-sprout`, `breeze-dapple`, utilidades `reveal` y `reveal-media` |

**Por qué existe la isla (constitución IX):** el HTML y el CSS no pueden hacer una simulación con viento compartido entre decenas de hojas y la rama. Para que pese poco, la isla solo monta el lienzo y difiere el motor.

**Aparición de las tarjetas sin problemas de contraste:** el texto solo se desplaza (`translate`), nunca cambia de opacidad, así axe nunca mide un texto a medio fundir. Solo la foto se funde.

## Dependencias nuevas
Ninguna. Sin GSAP ni three.js: costarían 25–150 kB y el presupuesto libre es de unos 20 kB.

## Comprobación de la constitución
- [x] **I. Lighthouse ≥ 90 × 4.** Isla < 1 kB y motor ≈ 2 kB comprimidos, descargados después de `load`. El canvas es `position: fixed` y no ocupa sitio (CLS 0). Se mide con el Lighthouse CI del preview en todas las plantillas y los 3 idiomas.
- [x] **II. Accesibilidad AA.** Canvas y decoración `aria-hidden`, sin foco ni clics. `prefers-reduced-motion` lo para todo (CA-5). WCAG 2.2.2 (pausar, detener, ocultar): el movimiento es decorativo y se detiene con la preferencia del sistema. Contraste intacto (el texto no se funde).
- [x] **III. SEO e i18n.** Los textos del hero salen de `messages/{es,en,de}.json` y se renderizan en el servidor.
- [x] **IV. Integridad del dominio.** No aplica.
- [x] **V. Pruebas.** Vitest al 100 % de ramas en `src/domain/breeze`; Playwright por CA en los 3 dispositivos, con axe.
- [x] **VI. Seguridad y privacidad.** No aplica.
- [x] **VII. Simplicidad.** Sin dependencias; CSS antes que JS.
- [x] **IX. Servidor primero.** Una sola isla, justificada arriba.

## Riesgos y alternativas
- **Rendimiento en móviles modestos:** 9 hojas y un `fillPath` por hoja y fotograma es poco; se para con la pestaña oculta. Si Lighthouse bajara, se desactiva el motor en anchos pequeños.
- **Firefox sin `animation-timeline`:** las tarjetas simplemente no se desplazan.
- **Alternativa descartada:** hojas en SVG animadas con CSS. Sin viento compartido y con más trabajo de estilos por fotograma.
