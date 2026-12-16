import { StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  FriendHeader,
  SheetTitle,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { SheetShell } from './SheetShell';
import { Byline, Hero, JumpButton, PlaceActions } from './SheetParts';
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
        <>
          {place && vote !== undefined ? (
            <PlaceActions vote={vote} onShare={onShare} onVote={onVote} />
          ) : null}
          <JumpButton onPress={onJumpIn} />
        </>
      }
    >
      {() => (
        <View>
          <FriendHeader
            name={friend.name}
            tag={friend.tag}
            avatarUri={friend.picture}
            avatarBackdrop={friend.color}
            style={styles.who}
          />
          {place ? (
            <>
              <SheetTitle
                title={place.title}
                numberOfLines={2}
                style={styles.title}
              />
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
  who: { marginTop: space['3xs'] },
  title: { marginTop: space['40'] },
  offline: { marginTop: space['40'], color: colors.white70 },
});
