import type { engine as en } from '../en/engine';

export const engine: Partial<Record<keyof typeof en, string>> = {
  EMOTES_EDIT: 'Editar',
  EMOTES_EMOTES: 'Emotes',
  EMOTES_EQUIP_EMOTE: 'Equipar Emote',
  TOOLTIP_ACTION_TAP: 'Tocar',
  TOOLTIP_ACTION_JUMP: 'Saltar',
  TOOLTIP_ACTION_PRIMARY: 'Principal',
  TOOLTIP_ACTION_SECONDARY: 'Secundaria',
  TOOLTIP_ACTION_1: 'Acción 1',
  TOOLTIP_ACTION_2: 'Acción 2',
  TOOLTIP_ACTION_3: 'Acción 3',
  TOOLTIP_ACTION_4: 'Acción 4',
  CHAT_SYSTEM_CHANGING_REALM: 'Intentando cambiar al Realm {realm}',
  CHAT_SYSTEM_CHANGING_WORLD: 'Intentando cambiar al World {world}',
  CHAT_SYSTEM_NO_CAMERA: 'No hay ninguna cámara activa',
  CHAT_SYSTEM_TELEPORTED: 'Te teletransportaste a {location}.',
  CHAT_SYSTEM_UNKNOWN_COMMAND: 'Comando desconocido. Escribe /help',
  CHAT_SYSTEM_GOTO_USAGE: 'Agrega adónde ir. Ejemplo: /goto 0,0',
  CHAT_SYSTEM_WORLD_USAGE:
    'Agrega el nombre de un World. Ejemplo: /world nombre-del-world',
  TOOLTIP_VIEW_PROFILE: 'Ver perfil',
  TOOLTIP_FOCUS_MODE: 'Modo enfoque',
  NAMEPLATE_PROFILE_LOADING: 'Cargando perfil…',
  NAMEPLATE_NO_PROFILE: 'Sin perfil',
  NAMEPLATE_PROFILE_UNAVAILABLE: 'Perfil no disponible',
  NAMEPLATE_PROFILE_CROSS_ENVIRONMENT: 'Perfil de otro entorno (.org)',
};
