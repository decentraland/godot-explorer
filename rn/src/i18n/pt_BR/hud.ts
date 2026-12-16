import type { hud as en } from '../en/hud';

export const hud: Partial<Record<keyof typeof en, string>> = {
  LOADING_ENJOY_EXPERIENCE: 'Curta sua experiência',
  LOADING_PERCENT: '{value}%',
  TIP_EMOTES:
    'Use Emotes para acenar, reagir e celebrar. Toque no ícone de Emote para abrir a roda',
  TIP_CREATOR_HUB:
    'Use o Creator Hub e crie seus próprios locais e experiências.',
  TIP_WEARABLES:
    'Wearables feitos pela comunidade definem seu visual com o tempo.',
  MODAL_SCENE_TIMEOUT_TITLE: 'Carregamento demora mais que o esperado',
  MODAL_SCENE_TIMEOUT_BODY:
    'Recarregue a experiência ou entre agora. Ela deve continuar a carregar em segundo plano.',
  MODAL_SCENE_TIMEOUT_PRIMARY: 'RECARREGAR',
  MODAL_SCENE_TIMEOUT_SECONDARY: 'ENTRAR AGORA',
  COMMON_UNKNOWN_USER: 'Desconhecido',
  CHAT_SYSTEM_SENDER: 'Sistema',
  CHAT_SYSTEM_WELCOME:
    '[color=#cfc][b]Bem-vindo à Decentraland! Respeite todos e aproveite.[/b][/color]',
  CHAT_HEADER_NEARBY: 'Perto',
  FOCUS_MODE_EXIT: 'Sair do modo foco',
  FOCUS_MODE_ROTATE: 'Girar tela',
  FOCUS_MODE_HIDE_CHAT: 'Ocultar chat',
  FOCUS_MODE_SHOW_CHAT: 'Mostrar chat',
  CHAT_WRITE_A_MESSAGE: 'Digite mensagem',
  CHAT_WRITE_A_MESSAGE_ELLIPSIS: 'Digite mensagem...',
  CHAT_SEND: 'ENVIAR',
  CONTROLS_FTUE_CHAT: 'Chat',
  CONTROLS_FTUE_EMOTES: 'Emotes',
  CONTROLS_FTUE_MENU: 'Menu',
  CONTROLS_FTUE_MOVEMENT: 'Movimento do personagem',
  CONTROLS_FTUE_TAP_TO_START: 'Toque na tela para começar a explorar',
  LOADING_BY: 'Por',
  LOADING_PROGRESS: '{loaded}/{total} recursos a {speed} mb/s',
  LOADING_CLOSE: 'Cancelar carregamento',
  LOADING_TIP_LABEL: 'Dica:',
  LOADING_TIP_FRIENDS:
    'Adicione amigos para se encontrarem de novo. Abra o perfil e toque em "Adicionar amigo".',
  LOADING_TIP_CHAT:
    'Abra o chat e comece uma conversa com quem está por perto.',
  TIP_CARD_EXPLORE:
    'Explore milhares de cenas feitas por criadores do mundo todo.',
  LOADING_FAILED_TITLE: 'Não foi possível carregar este lugar',
  LOADING_FAILED_BODY: 'Confira sua conexão e tente novamente.',
  LOADING_FAILED_BACK: 'VOLTAR',
  LOADING_FAILED_RETRY: 'TENTAR DE NOVO',
  HUD_MENU: 'Menu',
  HUD_CHAT: 'Chat',
  HUD_SHOW_UI: 'Mostrar interface',
  CHAT_NEW_MESSAGES: 'Novas mensagens',
  CHAT_CLOSE: 'Fechar chat',
  CHAT_CLOSE_INPUT: 'Fechar teclado',
  CHAT_LINK_OPEN_TITLE: 'Abrir link externo?',
  CHAT_LINK_OPEN_BODY: 'Você vai sair da Decentraland e abrir {url}.',
  CHAT_LINK_OPEN: 'ABRIR',
  CHAT_LINK_CANCEL: 'CANCELAR',
  CHAT_TELEPORT_TITLE: 'Teletransportar para {location}?',
  CHAT_TELEPORT_BODY: 'Você vai sair do lugar onde está.',
  CHAT_TELEPORT_GO: 'ACESSAR',
  WORLD_LEAVE_TITLE: 'Sair deste World?',
  WORLD_LEAVE_BODY: 'Você vai voltar aos menus.',
  WORLD_LEAVE_CONFIRM: 'SAIR',
};
