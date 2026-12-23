import { launchImageLibrary } from 'react-native-image-picker';

/** Longest side and JPEG quality of a picked photo. The report carries 3 images in 3 MiB (1 MiB
 * each): at this size even pure noise is near 0.6 MB. The engine capture uses the same numbers. */
const MAX_SIDE = 1280;
const QUALITY = 0.6;

/**
 * Opens the system photo picker (PHPicker on iOS, the Photo Picker on Android), which needs no
 * permission. Resolves with the file URI of a downscaled JPEG, or `null` when the player cancels;
 * rejects when the picker fails.
 */
export async function pickImage(): Promise<string | null> {
  const result = await launchImageLibrary({
    mediaType: 'photo',
    selectionLimit: 1,
    maxWidth: MAX_SIDE,
    maxHeight: MAX_SIDE,
    quality: QUALITY,
  });
  if (result.didCancel) {
    return null;
  }
  if (result.errorCode) {
    throw new Error(result.errorMessage ?? result.errorCode);
  }
  return result.assets?.[0]?.uri ?? null;
}
