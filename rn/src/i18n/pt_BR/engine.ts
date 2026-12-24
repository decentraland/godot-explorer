import type { engine as en } from '../en/engine';

export const engine: Partial<Record<keyof typeof en, string>> = {
  EMOTES_EDIT: 'Editar',
  EMOTES_EMOTES: 'Emotes',
  EMOTES_EQUIP_EMOTE: 'Equipar Emote',
  TOOLTIP_ACTION_TAP: 'Tocar',
  TOOLTIP_ACTION_JUMP: 'Pular',
  TOOLTIP_ACTION_PRIMARY: 'Primária',
  TOOLTIP_ACTION_SECONDARY: 'Secundária',
  TOOLTIP_ACTION_1: 'Ação 1',
  TOOLTIP_ACTION_2: 'Ação 2',
  TOOLTIP_ACTION_3: 'Ação 3',
  TOOLTIP_ACTION_4: 'Ação 4',
  CHAT_SYSTEM_CHANGING_REALM: 'Tentando ir para o Realm {realm}…',
  CHAT_SYSTEM_CHANGING_WORLD: 'Tentando ir para o World {world}…',
  CHAT_SYSTEM_NO_CAMERA: 'Sem câmera ativa',
  CHAT_SYSTEM_TELEPORTED: 'Você foi teletransportado para {location}.',
  CHAT_SYSTEM_UNKNOWN_COMMAND: 'Comando desconhecido. Digite /help',
  CHAT_SYSTEM_GOTO_USAGE: 'Adicione para onde ir. Exemplo: /goto 0,0',
  CHAT_SYSTEM_WORLD_USAGE:
    'Adicione o nome de um World. Exemplo: /world nome-do-world',
  TOOLTIP_VIEW_PROFILE: 'Ver perfil',
  TOOLTIP_FOCUS_MODE: 'Modo foco',
  NAMEPLATE_PROFILE_LOADING: 'Carregando perfil…',
  NAMEPLATE_NO_PROFILE: 'Sem perfil',
  NAMEPLATE_PROFILE_UNAVAILABLE: 'Perfil indisponível',
  NAMEPLATE_PROFILE_CROSS_ENVIRONMENT: 'Perfil de outro ambiente (.org)',
};
