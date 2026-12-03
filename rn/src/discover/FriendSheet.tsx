import { StyleSheet, View } from 'react-native';
import { AppText, colors, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { SheetShell } from './SheetShell';
import { FriendAvatar } from './MoreCards';
import { ActionRow, Byline, Hero, JumpButton } from './SheetParts';
import type { Friend } from './types';

const FRACTION = 0.605;

/** A friend and the place they are in; JUMP IN is the only action. */
export function FriendSheet({
  friend,
  downloadMb,
  onClose,
  onJumpIn,
}: {
  friend: Friend;
  downloadMb: number | null;
  onClose: () => void;
  onJumpIn: () => void;
}) {
  const { place } = friend;
  return (
    <SheetShell
      fraction={FRACTION}
      expandable={false}
      onClose={onClose}
      footer={
        <ActionRow>
          <JumpButton glyph={false} onPress={onJumpIn} />
        </ActionRow>
      }
    >
      {() => (
        <View>
          <View style={styles.who}>
            <FriendAvatar friend={friend} size={40} />
            <AppText variant="Account/Name">
              {friend.name}
              {friend.tag ? (
                <AppText
                  variant="Caption1"
                  style={styles.tag}
                >{` ${friend.tag}`}</AppText>
              ) : null}
            </AppText>
          </View>
          {place ? (
            <>
              <AppText variant="title" style={styles.title}>
                {place.title}
              </AppText>
              <Byline creator={place.creator} />
              <Hero image={place.image} downloadMb={downloadMb} />
            </>
          ) : (
            <AppText variant="body" style={styles.offline}>
              {t('DISCOVER_NOTHING_HERE')}
            </AppText>
          )}
        </View>
      )}
    </SheetShell>
  );
}

const styles = StyleSheet.create({
  who: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: u(10),
    marginTop: u(6),
  },
  tag: { color: colors.white70 },
  title: { marginTop: u(20) },
  offline: { marginTop: u(20), color: colors.white70 },
});
