import { launchImageLibrary } from 'react-native-image-picker';

/** Longest side and JPEG quality of a picked photo: the report carries 3 MiB of images in all. */
const MAX_SIDE = 1600;
const QUALITY = 0.7;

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
