import { StyleSheet, View } from 'react-native';
import { AppText, colors, u, space } from '@dcl/ui-native';
import { t } from '../i18n';
import { SheetShell } from './SheetShell';
import { FriendAvatar } from './MoreCards';
import {
  ActionRow,
  Byline,
  Hero,
  JumpButton,
  PlaceActions,
} from './SheetParts';
import type { Friend, VoteState } from './types';

const FRACTION = 0.605;

/** A friend and the place they are in, with that place's actions. */
export function FriendSheet({
  friend,
  downloadMb,
  vote,
  onClose,
  onJumpIn,
  onShare,
  onVote,
}: {
  friend: Friend;
  downloadMb: number | null;
  /** Undefined while the friend's place is loading: the actions show once it has. */
  vote: VoteState | undefined;
  onClose: () => void;
  onJumpIn: () => void;
  onShare: () => void;
  onVote: (vote: VoteState) => void;
}) {
  const { place } = friend;
  return (
    <SheetShell
      fraction={FRACTION}
      expandable={false}
      onClose={onClose}
      footer={
        <ActionRow>
          {place && vote !== undefined ? (
            <PlaceActions vote={vote} onShare={onShare} onVote={onVote} />
          ) : null}
          <JumpButton onPress={onJumpIn} />
        </ActionRow>
      }
    >
      {() => (
        <View>
          <View style={styles.who}>
            <FriendAvatar friend={friend} size={40} />
            <AppText variant="Account/Name" style={styles.name}>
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
              <AppText variant="title" numberOfLines={2} style={styles.title}>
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
    gap: space.lg,
    marginTop: space['3xs'],
  },
  name: { fontSize: u(17) },
  tag: { color: colors.white70 },
  title: { marginTop: space['40'], lineHeight: u(25.5) },
  offline: { marginTop: space['40'], color: colors.white70 },
});
