import type { addEmail as en } from '../en/addEmail';

export const addEmail: Partial<Record<keyof typeof en, string>> = {
  ADD_EMAIL_TITLE: 'Adicionar meu e-mail',
  ADD_EMAIL_TITLE_STREAK: 'Configure sua conta para resgatar sua recompensa',
  ADD_EMAIL_ADD: 'ADICIONAR',
  ADD_EMAIL_TOO_MANY_ATTEMPTS:
    'Muitas tentativas. Espere um instante e tente de novo.',
  ADD_EMAIL_FAILED_RETRY: 'Algo falhou. Por favor, tente novamente.',
  ADD_EMAIL_ERROR_TITLE: 'Algo deu errado aqui',
  ADD_EMAIL_ERROR_BODY: 'Algo deu errado. Tente novamente em instantes.',
  ADD_EMAIL_IN_USE_TITLE: 'E-mail já cadastrado',
  ADD_EMAIL_IN_USE_BODY:
    'Este e-mail já está associado a outra conta.\nTente um e-mail diferente.',
  ADD_EMAIL_DONE_TITLE: 'Tudo preparado',
  ADD_EMAIL_DONE_BODY: 'Seu e-mail foi adicionado à sua conta.',
  ADD_EMAIL_GOT_IT: 'ENTENDI',
  REWARD_BODY: 'Seu e-mail foi validado. Aproveite o Wearable gratuito!',
  REWARD_ALREADY_OWNED: 'Você já tem essa recompensa.',
  REWARD_CLAIM: 'RESGATAR RECOMPENSA',
  REWARD_CLAIMING: 'RESGATANDO...',
  REWARD_CLAIMED: 'RESGATADA',
  REWARD_TAP_TO_CONTINUE: 'Toque para continuar',
  REWARD_FAILED: 'Falha ao resgatar sua recompensa. Tente novamente.',
  REWARD_UNAVAILABLE: 'Esta recompensa não está disponível agora.',
  ADD_EMAIL_REVIEW_ACCOUNT:
    'Este e-mail entra por “Continuar com email”, não aqui.',
  REWARD_FAILED_CONNECTION:
    'Falha ao resgatar sua recompensa. Verifique sua conexão e tente novamente.',
};
