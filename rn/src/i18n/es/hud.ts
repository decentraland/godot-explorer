import type { hud as en } from '../en/hud';

export const hud: Partial<Record<keyof typeof en, string>> = {
  LOADING_ENJOY_EXPERIENCE: 'Disfruta de la experiencia',
  LOADING_PERCENT: '{value} %',
  TIP_EMOTES:
    'Usa Emotes para saludar o reaccionar. Toca el icono para abrir la rueda de Emotes.',
  TIP_CREATOR_HUB:
    'Usa el Creator Hub para crear tus propios mundos y experiencias.',
  TIP_WEARABLES:
    'Los Wearables definen tu aspecto con el tiempo. Creados por la comunidad.',
  MODAL_SCENE_TIMEOUT_TITLE: 'La carga está tardando más de lo previsto',
  MODAL_SCENE_TIMEOUT_BODY:
    'Recargar la experiencia o entrar ahora ? La descarga seguirá en segundo plano.',
  MODAL_SCENE_TIMEOUT_PRIMARY: 'RECARGAR',
  MODAL_SCENE_TIMEOUT_SECONDARY: 'ENTRAR IGUALMENTE',
  COMMON_UNKNOWN_USER: 'Desconocido',
  CHAT_SYSTEM_SENDER: 'Sistema',
  CHAT_SYSTEM_WELCOME:
    '[color=#cfc][b]¡Te damos la bienvenida a Decentraland! Respeta a los demás y diviértete.[/b][/color]',
  CHAT_HEADER_NEARBY: 'Cerca',
  FOCUS_MODE_EXIT: 'Salir del modo enfoque',
  FOCUS_MODE_ROTATE: 'Girar pantalla',
  FOCUS_MODE_HIDE_CHAT: 'Ocultar chat',
  FOCUS_MODE_SHOW_CHAT: 'Mostrar chat',
  CHAT_WRITE_A_MESSAGE: 'Escribe un mensaje',
  CHAT_WRITE_A_MESSAGE_ELLIPSIS: 'Escribe un mensaje...',
  CHAT_SEND: 'ENVIAR',
  CONTROLS_FTUE_CHAT: 'Chat',
  CONTROLS_FTUE_EMOTES: 'Emotes',
  CONTROLS_FTUE_MENU: 'Menú',
  CONTROLS_FTUE_MOVEMENT: 'Movimiento del personaje',
  CONTROLS_FTUE_TAP_TO_START: 'Toca la pantalla para empezar a explorar',
  LOADING_BY: 'Por',
  LOADING_PROGRESS: '{loaded}/{total} recursos a {speed} mb/s',
  LOADING_CLOSE: 'Cancelar carga',
  LOADING_TIP_LABEL: 'Consejo:',
  LOADING_TIP_FRIENDS:
    'Añade amigos para volver a encontrarse. Abre su perfil y toca "Añadir amigo".',
  LOADING_TIP_CHAT:
    'Abre el chat y empieza a conversar con la gente que está cerca.',
  TIP_CARD_EXPLORE:
    'Explora miles de escenas hechas por creadores de todo el mundo.',
  LOADING_FAILED_TITLE: 'No pudimos cargar este lugar',
  LOADING_FAILED_BODY: 'Comprueba tu conexión e inténtalo de nuevo.',
  LOADING_FAILED_BACK: 'ATRÁS',
  LOADING_FAILED_RETRY: 'REINTENTAR',
  HUD_MENU: 'Menú',
  HUD_CHAT: 'Chat',
  HUD_SHOW_UI: 'Mostrar interfaz',
  CHAT_NEW_MESSAGES: 'Mensajes nuevos',
  CHAT_CLOSE: 'Cerrar chat',
  CHAT_CLOSE_INPUT: 'Cerrar teclado',
  CHAT_LINK_OPEN_TITLE: '¿Abrir enlace externo?',
  CHAT_LINK_OPEN_BODY: 'Vas a salir de Decentraland para abrir {url}.',
  CHAT_LINK_OPEN: 'ABRIR',
  CHAT_LINK_CANCEL: 'CANCELAR',
  CHAT_TELEPORT_TITLE: '¿Teletransportarte a {location}?',
  CHAT_TELEPORT_BODY: 'Vas a dejar el lugar donde estás.',
  CHAT_TELEPORT_GO: 'ENTRAR',
  WORLD_LEAVE_TITLE: '¿Salir de este World?',
  WORLD_LEAVE_BODY: 'Volverás a los menús.',
  WORLD_LEAVE_CONFIRM: 'SALIR',
};
