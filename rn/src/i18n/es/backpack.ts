import type { backpack as en } from '../en/backpack';

export const backpack: Partial<Record<keyof typeof en, string>> = {
  BACKPACK_WEARABLES: 'Wearables',
  BACKPACK_EMOTES: 'Emotes',
  BACKPACK_WHEEL: 'Rueda',
  BACKPACK_ALL: 'Todo',
  BACKPACK_ALL_CAPS: 'TODO',
  BACKPACK_BODY: 'CUERPO',
  BACKPACK_FACE: 'CARA',
  BACKPACK_CLOTHING: 'ROPA',
  BACKPACK_EXTRAS: 'EXTRAS',
  BACKPACK_COLLECTIBLES: 'Coleccionables',
  BACKPACK_EQUIPPED: 'Equipado',
  BACKPACK_NOTHING_HERE_YET: 'Aquí no hay nada todavía',
  BACKPACK_SAVE_FAILED: 'No se guardó tu avatar',
  BACKPACK_SAVE_FAILED_BODY:
    'Revisa tu conexión a internet y vuelve a intentarlo.',
  BACKPACK_RECOMMENDED_FOR_YOU: 'Recomendado para ti',
  BACKPACK_GO_TO_SHOP: 'Ir al Shop',
  BACKPACK_GET_CREDITS: 'Obtener Credits',
  BACKPACK_DETAIL: 'Detalle',
  BACKPACK_CREDITS_UNAVAILABLE: 'Todavía no disponible',
  BACKPACK_CREDITS_UNAVAILABLE_BODY:
    'Todavía no puedes comprar Credits en esta versión.',
  BACKPACK_OK: 'OK',
};
