import { t } from '../i18n';
import { modalApi } from '../modals/bridge';

/** Where GET CREDITS goes. The credits shop is not in the app yet: a dialog says so. */
export function openCredits(): void {
  modalApi()?.show({
    key: 'backpack-credits-unavailable',
    title: t('BACKPACK_CREDITS_UNAVAILABLE'),
    body: t('BACKPACK_CREDITS_UNAVAILABLE_BODY'),
    buttons: [{ label: t('BACKPACK_OK') }],
  });
}
