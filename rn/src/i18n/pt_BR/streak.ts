import type { streak as en } from '../en/streak';

export const streak: Partial<Record<keyof typeof en, string>> = {
  STREAK_WIDGET_LABEL: 'Sequência de 7 dias',
  STREAK_WELCOME_TITLE: 'Acenda sua sequência',
  STREAK_WELCOME_BODY: 'Acesse todos os dias por 7 dias\npara {highlight}',
  STREAK_WELCOME_HIGHLIGHT: 'desbloquear 2 recompensas',
  STREAK_DAYS_TITLE: 'Sequência de {day} dia!',
  STREAK_DAYS_TITLE_PLURAL: 'Sequência de {day} dias!',
  STREAK_PROGRESS_BODY: 'Continue assim para desbloquear\n{highlight}',
  STREAK_PROGRESS_HIGHLIGHT: 'a recompensa do dia 3',
  STREAK_PROGRESS_FINAL_BODY:
    'Continue assim para desbloquear\nsua recompensa final',
  STREAK_LAST_DAY_BODY: 'Último dia para desbloquear\nsua recompensa final',
  STREAK_LOST_TITLE: 'Sua sequência acabou',
  STREAK_LOST_BODY:
    '{highlight} mas pode começar uma nova sequência de 7 dias hoje.',
  STREAK_LOST_HIGHLIGHT: 'Você perdeu um dia,',
  STREAK_LOST_LATE_BODY:
    'Você pode reiniciar a partir do dia 3 e continuar para sua recompensa final',
  STREAK_CLAIM_DAY_3_TITLE: 'Resgate sua recompensa do Dia 3!',
  STREAK_COMPLETE_TITLE: 'Completo!',
  STREAK_COMPLETE_LEAD: 'Você conseguiu!',
  STREAK_FINAL_BODY: 'Resgate sua recompensa final.',
  STREAK_BOTH_BODY: 'Resgate suas recompensas.',
  STREAK_EXCLUSIVE_REWARD: 'Recompensa exclusiva',
  STREAK_FOOTER: 'Um dia conta quando você acessa uma experiência.',
  STREAK_FOOTER_GUEST:
    'Termine de configurar sua conta para resgatar suas recompensas.',
  STREAK_LETS_GO: 'Vamos!',
  STREAK_GOT_IT: 'Entendi',
  STREAK_START_AGAIN: 'Começar de novo',
  STREAK_CLAIM: 'Resgatar',
  STREAK_CLAIM_REWARDS: 'Resgatar recompensas',
  STREAK_CLAIM_FAILED_LEAD: 'Falha ao resgatar sua recompensa.',
  STREAK_CLAIM_FAILED: 'Tente novamente.',
  STREAK_CLAIM_FAILED_CONNECTION: 'Verifique sua conexão e tente novamente.',
  SETTINGS_STREAK_SIMULATE_JUMP_IN: 'Simular acesso',
  SETTINGS_STREAK_ADVANCE_DAY: 'Avançar dia da sequência',
  SETTINGS_STREAK_REWIND_DAY: 'Retroceder dia da sequência',
  SETTINGS_STREAK_RESET: 'Reiniciar sequência',
};
