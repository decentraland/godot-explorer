import type { push as en } from '../en/push';

export const push: Partial<Record<keyof typeof en, string>> = {
  SETTINGS_NOTIFICATIONS: 'Notificações',
  NOTIF_DISABLED: 'Notificações push desativadas',
  NOTIF_ENABLE_BODY:
    'Para receber novidades do Decentraland, ative as notificações push nas configurações do dispositivo.',
  NOTIF_ENABLE: 'ATIVAR',
  NOTIF_ALL: 'Todas as notificações',
  NOTIF_TOP_EVENTS: 'Eventos em destaque',
  NOTIF_SCENE_REMINDERS: 'Lembretes de cenas',
  NOTIF_SOCIAL: 'Social',
  NOTIF_LOAD_FAILED:
    'Não foi possível carregar as configurações de notificações.',
  NOTIF_SETTINGS_FAILED:
    'Não foi possível abrir as configurações do dispositivo.',
  NOTIF_LOCAL_BODY_DONT_MISS_ACTION: 'Entre para não perder a ação!',
  NOTIF_LOCAL_BODY_DRESS_UP: 'Capriche no look e anime toda a festa',
  NOTIF_LOCAL_BODY_GANG_AWAITS: 'Sua turma espera. Entre e vá pra festa!',
  NOTIF_LOCAL_BODY_GATHER_YOUR_CREW: 'Junte sua turma e deixe a sua marca!',
  NOTIF_LOCAL_BODY_HOP_IN: 'Entre agora e não perca nada!',
  NOTIF_LOCAL_BODY_JOIN_YOUR_FRIENDS: 'Reúna amigos e conheça gente nova!',
  NOTIF_LOCAL_BODY_MEET_YOUR_PEOPLE: 'Junte-se à sua turma aqui',
  NOTIF_LOCAL_DAY1_BODY: 'Tem gente se encontrando na Decentraland.',
  NOTIF_LOCAL_DAY1_TITLE: 'Venha dar um oi 👋',
  NOTIF_LOCAL_EVENT_BEGINS: '{event} começa!',
  NOTIF_LOCAL_EVENT_IS_LIVE: '{event} ao vivo!',
  NOTIF_LOCAL_EVENT_IS_ON: '{event} no ar!',
  NOTIF_LOCAL_EVENT_IS_STARTING: '{event} vai começar!',
  NOTIF_LOCAL_EVENT_STARTED: '{event} começou!',
};
