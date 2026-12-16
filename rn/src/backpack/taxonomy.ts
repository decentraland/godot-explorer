import { core } from '../core';
import { CameraFocus, ColorTarget as CoreColorTarget } from '../core/native';
import type { I18nKey } from '../i18n';

export type TabKey = 'all' | 'body' | 'face' | 'clothing' | 'extras';

/** The avatar's colours. Facial hair and eyebrows have none of their own: they follow `hair`. */
export type ColorTarget = 'skin' | 'hair' | 'eyes';

/** A row entry under a tab: a wearable category, optionally with the colour its swatches edit. */
export type Slot = {
  key: string;
  label: I18nKey;
  category?: string;
  color?: ColorTarget;
};

export const TABS: { key: TabKey; label: I18nKey }[] = [
  { key: 'all', label: 'BACKPACK_ALL_CAPS' },
  { key: 'body', label: 'BACKPACK_BODY' },
  { key: 'face', label: 'BACKPACK_FACE' },
  { key: 'clothing', label: 'BACKPACK_CLOTHING' },
  { key: 'extras', label: 'BACKPACK_EXTRAS' },
];

export const SLOTS: Record<Exclude<TabKey, 'all'>, Slot[]> = {
  body: [
    {
      key: 'shape',
      label: 'BACKPACK_SLOT_SHAPE',
      category: 'body_shape',
      color: 'skin',
    },
    { key: 'skin', label: 'BACKPACK_SLOT_SKIN', category: 'skin' },
  ],
  face: [
    {
      key: 'hair',
      label: 'BACKPACK_SLOT_HAIR',
      category: 'hair',
      color: 'hair',
    },
    {
      key: 'facial_hair',
      label: 'BACKPACK_SLOT_FACIAL_HAIR',
      category: 'facial_hair',
    },
    {
      key: 'eyes',
      label: 'BACKPACK_SLOT_EYE',
      category: 'eyes',
      color: 'eyes',
    },
    {
      key: 'eyebrows',
      label: 'BACKPACK_SLOT_EYEBROWS',
      category: 'eyebrows',
    },
    { key: 'mouth', label: 'BACKPACK_SLOT_MOUTH', category: 'mouth' },
  ],
  clothing: [
    { key: 'upper_body', label: 'BACKPACK_SLOT_CHEST', category: 'upper_body' },
    { key: 'lower_body', label: 'BACKPACK_SLOT_LEGS', category: 'lower_body' },
    { key: 'feet', label: 'BACKPACK_SLOT_FEET', category: 'feet' },
    { key: 'hands_wear', label: 'BACKPACK_SLOT_HAND', category: 'hands_wear' },
  ],
  extras: [
    { key: 'hat', label: 'BACKPACK_SLOT_HAT', category: 'hat' },
    { key: 'helmet', label: 'BACKPACK_SLOT_HELMETS', category: 'helmet' },
    { key: 'tiara', label: 'BACKPACK_SLOT_TIARAS', category: 'tiara' },
    { key: 'eyewear', label: 'BACKPACK_SLOT_GLASSES', category: 'eyewear' },
    { key: 'mask', label: 'BACKPACK_SLOT_MASK', category: 'mask' },
    { key: 'earring', label: 'BACKPACK_SLOT_EARRINGS', category: 'earring' },
  ],
};

/** Body parts the avatar can't be without are the core's call. */
export const isRemovable = (category: string) =>
  core().isRemovableCategory(category);

export const COLOR_TITLES: Record<ColorTarget, I18nKey> = {
  skin: 'BACKPACK_COLOR_SKIN',
  hair: 'BACKPACK_COLOR_HAIR',
  eyes: 'BACKPACK_COLOR_EYES',
};

const CORE_COLOR: Record<ColorTarget, CoreColorTarget> = {
  skin: CoreColorTarget.Skin,
  hair: CoreColorTarget.Hair,
  eyes: CoreColorTarget.Eyes,
};

export const coreColorTarget = (target: ColorTarget): CoreColorTarget =>
  CORE_COLOR[target];

/** The swatches the editor offers, from the core. */
export const PALETTES: Record<ColorTarget, string[]> = {
  skin: core().avatarPalette(CoreColorTarget.Skin),
  hair: core().avatarPalette(CoreColorTarget.Hair),
  eyes: core().avatarPalette(CoreColorTarget.Eyes),
};

/** Focus per wearable category: the camera frames the body part the section dresses. */
const FOCUS_BY_CATEGORY: Record<string, CameraFocus> = {
  hair: CameraFocus.Head,
  facial_hair: CameraFocus.Head,
  eyes: CameraFocus.Head,
  eyebrows: CameraFocus.Head,
  mouth: CameraFocus.Head,
  hat: CameraFocus.Head,
  helmet: CameraFocus.Head,
  tiara: CameraFocus.Head,
  eyewear: CameraFocus.Head,
  mask: CameraFocus.Head,
  earring: CameraFocus.Head,
  upper_body: CameraFocus.Torso,
  lower_body: CameraFocus.Legs,
  feet: CameraFocus.Feet,
  hands_wear: CameraFocus.Hands,
};

/** Face and extras zoom to the head (Figma backpack-a 122-130); the rest shows the whole avatar. */
export const cameraFocusFor = (tab: TabKey): CameraFocus =>
  tab === 'face' || tab === 'extras' ? CameraFocus.Head : CameraFocus.Overall;

/** The focus of the section being dressed: its category wins over the tab. */
export const cameraFocusForSection = (
  tab: TabKey,
  category?: string,
): CameraFocus => (category ? FOCUS_BY_CATEGORY[category] : undefined) ?? cameraFocusFor(tab);

/** ALL and BODY frame the whole avatar in the whole window; the rest frames above the drawer. */
export const framesAboveDrawer = (tab: TabKey): boolean =>
  tab !== 'all' && tab !== 'body';
