import { ReactNode, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheet,
  colors,
  Icon,
  SHEET_HANDLE_HEIGHT,
  SheetFooter,
  Snap,
  u,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';

export type SheetSnap = 'collapsed' | 'expanded';

/**
 * Two-snap sheet over a dimmed backdrop: collapsed shows `fraction` of the screen, expanded fills it
 * and gains the close X. Dragging below collapsed, the backdrop and Android back all close it.
 * `footer` (the action buttons) stays pinned; `children` scroll only when expanded.
 */
export function SheetShell({
  fraction,
  initial = 'collapsed',
  expandable = true,
  onClose,
  children,
  footer,
  onSnapChange,
}: {
  fraction: number;
  initial?: SheetSnap;
  expandable?: boolean;
  onClose: () => void;
  children: (snap: SheetSnap) => ReactNode;
  footer: ReactNode;
  onSnapChange?: (snap: SheetSnap) => void;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [snap, setSnap] = useState<SheetSnap>(initial);
  const expanded = snap === 'expanded';
  const visible = expanded ? height : Math.round(height * fraction);

  const change = (next: Snap) => {
    if (next === 'peek') {
      onClose();
      return;
    }
    const target: SheetSnap =
      next === 'full' && expandable ? 'expanded' : 'collapsed';
    setSnap(target);
    onSnapChange?.(target);
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      {expanded ? null : (
        <Pressable
          accessibilityLabel={t('DISCOVER_CLOSE')}
          style={styles.scrim}
          onPress={onClose}
        />
      )}
      <BottomSheet
        snap={expanded ? 'full' : 'half'}
        onSnapChange={change}
        hideHandleWhenFull
        config={{ peek: 0, half: fraction, full: expandable ? 1 : fraction }}
      >
        <View style={{ height: visible - SHEET_HANDLE_HEIGHT }}>
          {expanded ? (
            <View style={styles.header}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('DISCOVER_CLOSE')}
                hitSlop={12}
                onPress={onClose}
                style={styles.close}
              >
                <Icon name="close" size={30} strokeWidth={2.2} />
              </Pressable>
            </View>
          ) : null}
          <ScrollView
            style={styles.scroll}
            scrollEnabled={expanded}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.content}
          >
            {children(snap)}
          </ScrollView>
          <SheetFooter bottomInset={insets.bottom}>{footer}</SheetFooter>
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.black40 },

  // Expanded: the X keeps its own band and the content scrolls below it, never under it.
  header: { height: u(76) },
  close: { position: 'absolute', top: u(15), left: u(24) },
  scroll: { flex: 1 },
  content: { paddingHorizontal: space['2xl'], paddingBottom: space['30'] },
});

/** What sits under a sheet: Figma blurs it behind the 40% scrim (Android 12+ only; elsewhere it is just dimmed). */
export const behindSheet = { filter: [{ blur: 3 }] } as const;
