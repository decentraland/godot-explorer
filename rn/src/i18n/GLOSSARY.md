# Translation glossary

Binding decisions for `es` and `pt_BR`. Consistency across 600+ short strings is what makes a
translation feel native; ad-hoc choices are what make it feel machine-made. Consult this before
translating, and extend it when a new product term appears.

## Register

| Locale  | Address the user as | Notes                                                                                                                                                                  |
| ------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `es`    | **tú** (informal)   | Neutral/international Spanish. Avoid `vos` and avoid `usted`. Prefer vocabulary shared across Spain and Latin America (`ordenador`/`computadora` → say `dispositivo`). |
| `pt_BR` | **você** (informal) | Brazilian Portuguese. Never European forms (`ecrã`, `telemóvel`, `utilizador`, `ficheiro`).                                                                            |

Both match Decentraland's existing product tone: direct, brief, friendly. Prefer the imperative
for buttons (`Guardar`, `Salvar`) over the infinitive-as-noun.

## Terms that stay in English

These are product nouns and brand surfaces. Translating them breaks recognition against the
Marketplace, the docs and the wider community, which are English everywhere.

Wearable · Emote · Passport · Backpack · MANA · Genesis City · Parcel · Estate · Scene ·
Realm · Marketplace · Decentraland · Smart Wearable · Snapshot · DAO · World · Skybox ·
Credits · Shop · Wallet · NAME · LAND · Parcels · Estates · DEV TOOLS

Keep them capitalized as above and do **not** inflect them into Spanish/Portuguese plurals
beyond a bare `s` (`Wearables`, `Emotes`). One exception: `pt_BR` says `Mochila` for Backpack.

## Terms that are translated

| English            | `es`                           | `pt_BR`                |
| ------------------ | ------------------------------ | ---------------------- |
| Settings           | Ajustes                        | Ajustes                |
| Profile            | Perfil                         | Perfil                 |
| Friends            | Amigos                         | Amigos                 |
| Friend request     | Solicitud de amistad           | Pedido de amizade      |
| Community          | Comunidad                      | Comunidade             |
| Nearby             | Cerca                          | Por perto              |
| Places             | Lugares                        | Lugares                |
| Events             | Eventos                        | Eventos                |
| Discover           | Descubrir                      | Explorar               |
| Chat               | Chat                           | Chat                   |
| Voice chat         | Chat de voz                    | Chat de voz            |
| Sign in / Sign out | Iniciar sesión / Cerrar sesión | Entrar / Sair          |
| Loading…           | Cargando…                      | Carregando…            |
| Retry (button)     | Reintentar                     | Tentar de novo         |
| Skip               | Omitir                         | Pular                  |
| Jump In (button)   | ENTRAR                         | ACESSAR                |
| Done               | Listo                          | Pronto                 |
| Save               | Guardar                        | Salvar                 |
| Cancel             | Cancelar                       | Cancelar               |
| Close              | Cerrar                         | Fechar                 |
| Back               | Atrás                          | Voltar                 |
| Next               | Siguiente                      | Avançar                |
| Owner / Creator    | Propietario / Creador          | Proprietário / Criador |
| Preview            | Vista previa                   | Prévia                 |
| Report             | Reportar                       | Denunciar              |
| Block / Unblock    | Bloquear / Desbloquear         | Bloquear / Desbloquear |
| Mute / Unmute      | Silenciar / Activar sonido     | Silenciar / Ativar som |
| Reward             | Recompensa                     | Recompensa             |
| Claim (a reward)   | Reclamar                       | Resgatar               |
| Streak (login)     | Racha                          | Sequência              |

## Mechanical rules

- **Placeholders are code, and always named.** `{name}` must survive verbatim. Reorder them
  freely to suit the target grammar — that is exactly why they are named, and why positional
  `%s` is rejected outright — but never rename, drop or invent one. The jest check `i18n-coverage` fails the
  build when a translation changes the placeholders. An unfilled field renders as literal `{braces}` on screen.
- **Padding and decimals are not the translator's problem.** `String.format()` has no format
  spec, so any such rendering happens in the calling code before substitution.
- **BBCode is markup.** `[b]`, `[color=#RRGGBB]`, `[/color]` pass through untouched; translate
  only the text between tags.
- **Never translate the key**, only its value in `src/i18n/<locale>/`.
- **ALL-CAPS source stays ALL-CAPS** (button and section labels). Spanish and Portuguese
  uppercase keeps its accents: `SESIÓN`, `NOTIFICAÇÕES`.
- **Length.** ES/pt-BR run 20–30% longer than English. On buttons, tabs and chips choose the
  shorter natural wording rather than expecting the layout to absorb it.
- **Sentence case** for prose and labels; do not copy English title case.
- **Ellipsis**: match the source character (`...` vs `…`) rather than normalizing it.
