# Discover horizontal (en juego): Figma vs app

Rama `feat/discover-landscape` (desde `origin/main`). Figma: `HUD-Revamp` (`nxP78pUCEHj3BY0meiXipe`), sección Discover (`1686:6962`). Los botones y controles del HUD que dibujan esos frames son del HUD del juego y no se tocan acá.

**Estado:** el panel Discover del menú en juego, su menú de tres puntos, los modales de lugar y evento y el aviso de Respawn siguen el Figma salvo lo listado abajo. Comparado en la captura web del CI (1600×720, una por frame) con `spec_diff.py`, midiendo la tinta del texto y a ojo. Las vistas horizontales que la diseñadora agregó al final de `DCl-RL-Discover` (`125:2915`) son idénticas, píxel a píxel, a las de `HUD-Revamp`: no hay un diseño distinto. La verificación en teléfono está en el PR.

## Frames comparados

| Frame | Estado | Vista previa |
|---|---|---|
| `367:5030`, `1351:15367` | Discover arriba (Featured, Events) | `menu__discover__367-5030`, `…__1351-15367` |
| `888:16872` | Lista desplazada al final, encabezado fijo | `menu__discover__888-16872` |
| `1511:6307` | Solo Events (sin Featured) | `menu__discover-event__1511-6307` |
| `609:3721`, `893:15236`, `893:15568`, `894:17477` | Menú de tres puntos abierto | `menu__discover-menu-open__…` |
| `1625:9605` | Menú abierto, Reload | `extra/menu-discover-respawn` |
| `1625:9706` | Confirmación "Stuck somewhere?" | `extra/menu-reload-confirmation` |
| `1351:15649` | Modal de lugar | `menu__discover-place__1351-15649` |
| `1511:6210` | Modal de evento en vivo | `menu__discover-event-live__1511-6210` |
| `1525:5237`, `1525:5303` | Modal de evento: Remind me / Reminder set | `menu__discover-event-reminder__…`, `…-set__…` |
| `893:14904` | Share | Es la hoja de compartir del sistema: no hay pantalla de la app. |

## Lo que se cambió

- **Riel lateral:** ahora es el `NavBar` horizontal del DS (`BottomNav landscape`) con sus seis ítems de 64 px, el indicador de selección con brillo, `colors.navbar` y esquinas de 8 px. Antes era un riel propio con íconos de 48 px y un hex suelto. Con foto propia en el perfil (`NavProfile`).
- **Encabezado:** título 38 px Semi Bold, "by" en Lavender Light y el nombre en Snow (24 px), tres puntos de 58 px. **Queda fijo**: la lista se desplaza por debajo (frame `888:16872`).
- **Secciones:** títulos con el estilo `H4` en Pearl, huecos de 24 y 20 px con tokens, tarjetas `Cards-Discovery` del DS (las de Discover vertical), botón Explore more = `Button` outline.
- **Etiquetas:** `EventTimeTag` y `EventBadge` del DS. Se borró `menu/Tags.tsx`, que repetía las etiquetas con hex sueltos.
- **Menú de tres puntos:** íconos `Icon/Menu` de Figma (`reload`, `Share`, `Report`, `Bug`) a 32 px. `reload` es nuevo: Figma lo dibuja en un componente de 24 px, así que va en su caja de 32.
- **Modales de lugar y evento:** `PlaceModal` es ahora una envoltura de `PlaceModalLandscape` del DS (hasta ahora el DS tenía el componente y la app una copia). El DS ganó `art`, `trending` y `disabled`; el cerrar pasa de 54 a 36 px (nodo `Close` del DS y del HUD); el botón Reminder tiene tamaño Medium (74 px).
- **Galería:** `888` y `367` estaban cruzados; `609` no abría el menú; se agregaron `1351-15367` y las dos vistas del Respawn.

## Aceptado o abierto

| # | Qué | Nota |
|---|---|---|
| 1 | **Modal de lugar sin contador de jugadores.** | El Figma no dibuja etiquetas en el modal de lugar; la app mostraba el contador. Se siguió el Figma. |
| 2 | **Etiqueta Featured en la tarjeta de evento.** | Es propia de la tarjeta (un solo componente): la muestra un evento destacado que no es Trending, en el panel en juego y en el Discover vertical. Los frames de Figma no la dibujan en la tarjeta (solo en el modal). |
| 3 | **Tres puntos del frame `888:16872` en lavanda, en `367:5030` en blanco.** | Inconsistencia del Figma; se usó Snow (el frame principal). |
| 4 | **Caja del menú de tres puntos 4 px más alta** (370 vs 366). | Es el `Menu` compartido del DS; las filas coinciden. Sin tocar. |
| 5 | **Texto 1–3 px más arriba o abajo** en la captura web (la tinta del título del encabezado, el nombre de las tarjetas). | Las cajas coinciden (tarjeta en 228, estadísticas en 441,5, riel y modal exactos; viewport de 800×360 dp, escala 1). La diferencia está en la posición del glifo dentro de la línea, que en la web no es la de Figma. A confirmar en teléfono. |
| 8 | **Marco del título de sección.** | En Figma el de Featured mide 40 px y el de Events 34; la app usa 40 en todos, así que Events baja unos px respecto del frame. |
| 6 | **Reporte de bug y Report content** en vertical. | Fuera de alcance (horizontal solamente). El formulario de contenido es una página web. |
| 7 | **Música de Discover.** | Aparte: el motor tiene `MusicPlayer` pero nada reproduce la pista del lobby en la 2.x. |
| 9 | **Desenfoque del fondo del riel** (`NavBar/Landscape`, blur 16). | No se puede: detrás del riel está el mundo, una superficie nativa de Godot, y React Native solo desenfoca su propio contenido. Se usa el relleno `#1A0925` al 90 % del Figma. |
