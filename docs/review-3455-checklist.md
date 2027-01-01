# Review #3455 — checklist

Head reviewed: `2f2485aa7`. Fuentes: QA de JoanaDN (CHANGES_REQUESTED) y round 3 de regenesis-claw (APPROVED con P2s).

## QA – JoanaDN (device, Android + iOS)

| # | Hallazgo | Plataforma | Estado |
|---|----------|-----------|--------|
| Q1 | Avatar preview al login muestra el avatar de la cuenta anterior (iOS nunca recarga; Android 2–3 s) | ambas | TODO |
| Q2 | El avatar cambia de tamaño al azar dentro del backpack | ambas | TODO |
| Q3 | El ícono del avatar en el mundo es un círculo blanco | ambas | TODO |
| Q4 | Tras reiniciar la app el avatar 3D no coincide con el del jugador; se arregla al cambiar de navbar | ambas | TODO |
| Q5 | Las emotes muestran una card de placeholder en la card del jugador | ambas | TODO |
| Q6 | Cards de jugador vacías/incompletas: faltan wearables y opciones Social | ambas | TODO |
| Q7 | La card de jugador no se puede abrir dos veces seguidas si no se mueve la mira | ambas | TODO |
| Q8 | Arrastrar/rotar el personaje en la vista de perfil abre o desliza la card | ambas | TODO |
| Q9 | Baja probabilidad de que MI avatar aparezca en la card de otro jugador | iOS solo | TODO |
| Q10 | El avatar preview queda por ENCIMA de RN | Android solo | TODO |
| Q11 | No se puede rotar el avatar (pasa en todas las pantallas) | Android solo | TODO |

## Round 3 – regenesis-claw (P2)

| # | Hallazgo | Estado |
|---|----------|--------|
| R1 | `project.godot` re-guardado por el editor en `2f2485aa`: se perdió el comentario de Jolt y la sección se movió | TODO |
| R2 | El hueco de loading oculta el motor sólo en iOS (`hasGodotSurface()`): ¿qué se ve en Android en la primera apertura? | TODO |
| R3 | El fix de latencia no tiene medición en device; `request_face` sigue lanzando un `avatar_preview.tscn` off-screen por cada `Backpack::apply`, sin guard de in-flight | TODO |

## Abiertos de rondas previas

| # | Hallazgo | Estado |
|---|----------|--------|
| P1 | El PR body dice que el Backpack "still lays out as before" (regression box) | TODO |
| P2 | `request_face` coalescing (#5 de round 1) | TODO |
