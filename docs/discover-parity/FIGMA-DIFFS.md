# Discover: Figma vs app

Rama `feat/discover-parity` (desde `origin/main`). Figma: `DCl-RL-Discover` (`Tz8ekjVNmv2OpkmfZb8KwU`, página HI-FI). Panel landscape (`HUD-Revamp`, `1686:6962`): ver `LANDSCAPE-FIGMA-DIFFS.md`.

**Estado:** el Discover vertical está alineado con el Figma salvo lo listado abajo. Comparado en Android (Galaxy S25 y emulador) a 720×1600 @ 320 dpi, 1 px de captura = 1 px del frame, con datos de prueba. Tests, `tsc` y eslint pasan. **No probado:** iOS, Android ≤ 11 y la app con engine.

## Reglas que se siguieron

- Manda el Figma; si se contradice, el frame más nuevo (id de nodo mayor).
- Todo color, texto y componente sale del design system (`@dcl/ui-native`); sin hex en línea.
- Nombres: *Jump back in* en toda la app, *Most Active* en búsqueda, *Popular* en el Home (solo está en los frames nuevos).
- Sin amigos ficticios: Friends y Jump back in se ocultan a un usuario nuevo.

## Lo que quedó hecho

- **Home y categorías:** banners, fila Game/Social/Music/Art, Jump back in, Game Jam (nuevo), Popular, Friends, New in Decentraland, Events, Favorites, My Places; fondo = `BrandBackground glow` (diferencia 0 contra el frame); tile estacional de Halloween.
- **Sheets de lugar y evento:** posiciones, título, hero, stats, botones (`Button` del DS para JUMP IN y REMIND ME), corazón, like/dislike rellenos, chips con `TagCategory`, velo 40 % y blur de 3 dp detrás.
- **Aviso de descarga** ("May download up to XX MB"): ahora se calcula como en la 1.x (mundos 100 MB, lugares 15 MB por parcela hasta 300) y aparece en lugares y eventos. Antes nunca se mostraba.
- **Tags de evento:** `EventTimeTag` y `EventBadge` del DS, todos de 16 dp de alto.
- **Búsqueda:** sugerencias, recientes, resultados, sin resultados y error según las notas del Figma; tildes ignoradas en la comparación local.
- **Errores:** `EmptyState` del DS centrado; sin botón (el Figma no lo tiene), se reintenta tocando el mensaje.
- **Centrado:** el auto layout del Figma centra el contenido de Discover en horizontal (frame de 360 dp con clip). La columna de Discover mide como máximo 360 dp escalados y queda centrada; en un teléfono más ancho que el frame (415 dp) los márgenes son iguales a los dos lados (antes sobraba todo a la derecha). El footer sigue a todo el ancho.
- **Gallery:** se borraron 8 ids cuyo frame ya no existe.
- **Card Add email para guests** (`Discover-GuestPlayer`, `2471:25319`): componente `Notification` del DS arriba del Home si `core().isGuest()`. Medida en la captura web del CI: encabezado y título al mismo píxel, borde superior en el mismo píxel, borde inferior +2 px (alto del componente), botón y banner +1 px, colores exactos. El botón va **disabled** hasta el flujo de email (#3500). [Comparación en «Discover contra Figma» (frame `Discover-GuestPlayer`)](https://artifacts.dclregenesislabs.xyz/7beb71f3-4949-4d1f-855e-8d41f8dd5e81).

## Abierto

| # | Qué | Decisión necesaria |
|---|---|---|
| 1 | **`DiscoverIngame`** ("Explore more" dentro del juego): es otra pantalla, más vieja, que no coincide con el frame vigente (`1653:26148`: es el Home sin barra). Propuesta: reemplazarla por `DiscoverScreen` con `onBack`. | Hacerlo con una build con engine; el salto al mundo desmonta el mundo y cambia la orientación. |
| 2 | **Like seleccionado:** el Figma de la sheet (`319:5158`) lo dibuja blanco y macizo; el `IconButton big` del DS (`Button/Discover`) lo pone lavanda al seleccionar y el glifo `likeFilled` tiene contorno. Los botones cuadrados de las sheets ya son `IconButton big`. | ¿Manda el frame de la sheet o el componente? |
| 3 | **Aviso de descarga:** la nota del Figma (`771:16245`) dice "iOS". | ¿Solo iOS o todas las plataformas (como la 1.x)? |
| 4 | **Blur en iOS:** `filter: blur` solo existe en Android 12+; en iOS queda solo el velo. | ¿Se acepta o se agrega una librería? |
| 5 | **Sheet de amigo** (`1539:20007`): el Figma dibuja los tres cuadrados + JUMP IN; la app solo JUMP IN. | Confirmar con diseño. |
| 6 | **Tile de Christmas** (`2367:18553`) y **música de temporada** (`ambient_url` expuesto, nadie lo reproduce). | Dónde viven los íconos de temporada y quién reproduce la música. |
| 7 | **Resultados de búsqueda:** el Figma muestra Events, Jump back in, Most Active y Favorites en ese orden; la app, Featured y Events primero. | Es de datos/orden, no de estilo. |
| 8 | **Avatares de amigos:** falta la imagen real; hoy es una inicial sobre fondo pastel. | Cuando haya amigos reales. |
| 9 | **Add email no hace nada:** `startEmailUpgrade` del core está vacío, en la card de Discover y en Settings. El motor ya tiene `link_email`; falta la pantalla de email y código. | Flujo a definir (issue). |

## Diferencias menores (no bloquean)

- Título largo de lugar puede tocar el corazón en la 2.ª línea.
- Home en carga: títulos ≈ 6 px más abajo que `2289:72246`.
- Banner de Halloween: el botón usa otro ícono en el Figma (`2190:22565`).
- Sugerencias por coordenada parcial (`44,`): el Figma muestra lugares; la app solo con coordenada completa.
- Ícono de compartir: el del DS está espejado respecto del Figma de Discover; no se tocó porque es del DS.
- Skeleton de la sheet: el degradé se desvanece a la derecha; el Figma es plano.
- Barra inferior del gallery 24 px más baja (`bottomInset = 0`); en un teléfono real se compensa.
- Varios ids del gallery muestran el mismo Home aunque en el Figma son estados distintos (scroll).

## Cómo se midió

`tools/ui-spec/rn_capture.sh --normalize` captura cada id del gallery por deep link (`dclrn://preview/<id>`); se compara lado a lado con `get_screenshot` del frame y se miden bordes, filas de texto (`scripts/text_rows.sh`) y colores en los puntos corregidos. Las comparaciones finales están en el [artifact Discover vs Figma](https://artifacts.dclregenesislabs.xyz/7beb71f3-4949-4d1f-855e-8d41f8dd5e81).
