import { u } from '@dcl/ui-native';

export type Insets = {
  top: number;
  left: number;
  right: number;
  bottom: number;
};

/** Figma frame the HUD was drawn on; sizes below are in these px (dp = px / 2 via `u`). */
export const HUD_FRAME = { width: 1600, height: 720 } as const;

/** `hud_margins.tres` landscape floor, in 720-high viewport px, on top of the device insets. */
export const HUD_MARGIN_FLOOR: Insets = {
  left: 108,
  top: 32,
  right: 108,
  bottom: 45,
};

/** Right/bottom corner where the native gamepad lives: RN keeps x >= minX and y >= minY clear. */
export const GAMEPAD_ZONE = { minX: 1180, minY: 380 } as const;

/** Native floating-joystick area (left ~40%, below the chat column); only the emote button sits inside. */
export const JOYSTICK_ZONE = { x: 0, y: 380, width: 640, height: 340 } as const;

/** Resting joystick base, which the controls overlay and the tutorial point at. */
export const JOYSTICK_BASE = {
  x: 180,
  y: 433,
  width: 172,
  height: 170,
} as const;

export const HUD_SIZES = {
  menu: 82,
  chat: 66,
  emote: 80,
  hideUi: 64,
  /** Figma `space/40` between the Menu and Chat buttons. */
  groupGap: 40,
  chatPanelWidth: 450,
  chatMessagesHeight: 278,
  /** The chat while typing: messages column and the input above the keyboard. */
  chatTypingWidth: 720,
  chatTypingInputHeight: 60,
  notificationsWidth: 337,
} as const;

export type Rect = { left: number; top: number; width: number; height: number };

/** Figma px of the HUD frame -> dp from the screen's top-left, on the same floor as the buttons. */
export function hudPoint(x: number, y: number, insets: Insets) {
  return {
    x: insets.left + u((x - HUD_MARGIN_FLOOR.left) / 2),
    y: insets.top + u((y - HUD_MARGIN_FLOOR.top) / 2),
  };
}

/** Where the Menu and Chat buttons sit: one row at the HUD's top-left corner, centred vertically. */
export function hudButtonRects(insets: Insets): { menu: Rect; chat: Rect } {
  const menu = u(HUD_SIZES.menu / 2);
  const chat = u(HUD_SIZES.chat / 2);
  return {
    menu: { left: insets.left, top: insets.top, width: menu, height: menu },
    chat: {
      left: insets.left + menu + u(HUD_SIZES.groupGap / 2),
      top: insets.top + (menu - chat) / 2,
      width: chat,
      height: chat,
    },
  };
}

/** Centre of the resting joystick base. */
export const joystickCenter = (insets: Insets) =>
  hudPoint(
    JOYSTICK_BASE.x + JOYSTICK_BASE.width / 2,
    JOYSTICK_BASE.y + JOYSTICK_BASE.height / 2,
    insets,
  );

/** Where a touch reaches the native joystick, down to the screen's bottom edge. */
export const joystickZone = (screenHeight: number): Rect => ({
  left: 0,
  top: u(JOYSTICK_ZONE.y / 2),
  width: u(JOYSTICK_ZONE.width / 2),
  height: screenHeight - u(JOYSTICK_ZONE.y / 2),
});

/** Effective HUD insets in dp: the larger of the device inset and the Godot margin floor. */
export function hudInsets(device: Insets): Insets {
  return {
    left: Math.max(device.left, u(HUD_MARGIN_FLOOR.left / 2)),
    top: Math.max(device.top, u(HUD_MARGIN_FLOOR.top / 2)),
    right: Math.max(device.right, u(HUD_MARGIN_FLOOR.right / 2)),
    bottom: Math.max(device.bottom, u(HUD_MARGIN_FLOOR.bottom / 2)),
  };
}

/** True when a point in 720-high landscape px falls where RN must let touches through to Godot. */
export function isNativeTouchZone(x: number, y: number): boolean {
  const gamepad = x >= GAMEPAD_ZONE.minX && y >= GAMEPAD_ZONE.minY;
  const joystick =
    x >= JOYSTICK_ZONE.x &&
    x < JOYSTICK_ZONE.x + JOYSTICK_ZONE.width &&
    y >= JOYSTICK_ZONE.y &&
    y < JOYSTICK_ZONE.y + JOYSTICK_ZONE.height;
  return gamepad || joystick;
}

/** `Button/HUD` of the vertical chat (Chat and flip), in Figma px. */
export const HUD_PORTRAIT_BUTTON = 88;

/** The chat panel starts 42 px under the buttons: Figma draws it with no spacing variable. */
export const HUD_PORTRAIT_PANEL_GAP = u(21);

/** `hud_margins.tres` portrait floor, in 720-wide viewport px: the notch row, the 24 px gutters and the
 * 64 px under the chat panel. */
export const HUD_PORTRAIT_FLOOR: Insets = {
  left: 24,
  top: 92,
  right: 24,
  bottom: 64,
};

/** Effective HUD insets of the vertical layout, in dp. */
export function hudPortraitInsets(device: Insets): Insets {
  return {
    left: Math.max(device.left, u(HUD_PORTRAIT_FLOOR.left / 2)),
    top: Math.max(device.top, u(HUD_PORTRAIT_FLOOR.top / 2)),
    right: Math.max(device.right, u(HUD_PORTRAIT_FLOOR.right / 2)),
    bottom: Math.max(device.bottom, u(HUD_PORTRAIT_FLOOR.bottom / 2)),
  };
}
