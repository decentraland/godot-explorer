import type { addEmail as en } from '../en/addEmail';

export const addEmail: Partial<Record<keyof typeof en, string>> = {
  ADD_EMAIL_TITLE: 'Añadir mi email',
  ADD_EMAIL_TITLE_STREAK: 'Configura tu cuenta para reclamar tu recompensa',
  ADD_EMAIL_ADD: 'AÑADIR',
  ADD_EMAIL_TOO_MANY_ATTEMPTS:
    'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
  ADD_EMAIL_FAILED_RETRY: 'Algo ha salido mal. Inténtalo de nuevo.',
  ADD_EMAIL_ERROR_TITLE: 'Algo ha salido mal',
  ADD_EMAIL_ERROR_BODY: 'Algo ha salido mal. Inténtalo más tarde.',
  ADD_EMAIL_IN_USE_TITLE: 'Email ya en uso',
  ADD_EMAIL_IN_USE_BODY:
    'Este email ya está vinculado a otra cuenta.\nPrueba con otro email.',
  ADD_EMAIL_DONE_TITLE: 'Todo listo',
  ADD_EMAIL_DONE_BODY: 'Tu email se ha añadido a tu cuenta.',
  ADD_EMAIL_GOT_IT: 'ENTENDIDO',
  REWARD_BODY: 'Tu email se ha verificado. ¡Disfruta tu Wearable gratis!',
  REWARD_ALREADY_OWNED: 'Ya tienes esta recompensa.',
  REWARD_CLAIM: 'RECLAMAR RECOMPENSA',
  REWARD_CLAIMING: 'RECLAMANDO...',
  REWARD_CLAIMED: 'RECLAMADA',
  REWARD_TAP_TO_CONTINUE: 'Toca para continuar',
  REWARD_FAILED: 'No se pudo reclamar tu recompensa. Inténtalo de nuevo.',
  REWARD_UNAVAILABLE: 'Esta recompensa no está disponible ahora.',
  ADD_EMAIL_REVIEW_ACCOUNT:
    'Este email inicia sesión desde «Continuar con email», no aquí.',
  REWARD_FAILED_CONNECTION:
    'No se pudo reclamar tu recompensa. Revisa tu conexión e inténtalo de nuevo.',
};
