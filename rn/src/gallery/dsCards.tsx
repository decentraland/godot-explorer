// Design System Mobile: the Cards_Backpack, Cards_Discover, Friends and Skeleton pages and the Modals page
// `Sheet`, `Modal/Claim` and `MOdal-OTP`, every variant; the Discover sheets' parts, not in Figma yet.
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  AppText,
  AvatarCard,
  BrandBackground,
  Button,
  ClaimDialog,
  ClaimState,
  OtpDialog,
  OtpState,
  colors,
  DataNotice,
  Description,
  DetailRow,
  Divider,
  DiscoverCard,
  DiscoverCardSkeleton,
  Feature,
  FriendCard,
  FriendRow,
  FriendRowSkeleton,
  EmptyState,
  EventBadge,
  EventTimeTag,
  EventDateRow,
  EventVenueRow,
  FriendHeader,
  HeroImage,
  Icon,
  fonts,
  ItemCard,
  LinearFill,
  ProfileCard,
  RarityLabel,
  RarityBackground,
  rarityColors,
  Rarity,
  SectionCollapsible,
  Scrim,
  Sheet,
  SheetTitle,
  Skeleton,
  space,
  u,
} from '@dcl/ui-native';
import { registerPreview } from './registry';

const noop = () => {};
const claimReward = require('../assets/claim-reward.webp');
const RARITIES: Rarity[] = [
  'base',
  'common',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'exotic',
  'mythic',
  'unique',
];
const art = (
  <LinearFill
    angle={135}
    stops={[
      { offset: 0, color: '#2A6FB5' },
      { offset: 1, color: '#C7742E' },
    ]}
  />
);

function Label({ children }: { children: string }) {
  return <AppText style={styles.label}>{children}</AppText>;
}

registerPreview('extra/ds-cards-backpack', {
  title: 'DS: Cards_Backpack',
  orientation: 'portrait',
  render: () => (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Label>Rarity-Backgrounds</Label>
      <View style={styles.wrap}>
        {RARITIES.map(rarity => (
          <View key={rarity} style={styles.swatch}>
            <RarityBackground rarity={rarity} />
          </View>
        ))}
        <View style={styles.swatch}>
          <RarityBackground disabled />
        </View>
      </View>
      <Label>Cards-Wearables</Label>
      <View style={styles.wrap}>
        <ItemCard style={styles.card} onPress={noop} />
        <ItemCard style={styles.card} state="unequip" actionLabel="Unequip" />
        <ItemCard style={styles.card} state="disabled" />
        <ItemCard style={styles.card} state="equipped" />
        <ItemCard style={styles.card} state="equip" actionLabel="Equip" />
        <ItemCard style={styles.card} state="detail" actionLabel="Detail" />
        <ItemCard style={styles.card} rarity="epic" price="0" />
        <ItemCard style={styles.card} rarity="mythic" newLabel="New" />
        <ItemCard style={styles.card} state="selected" />
        <ItemCard style={styles.card} empty />
        <ItemCard style={styles.card} empty state="selected" />
        <ItemCard style={styles.card} empty state="disabled" />
      </View>
      <Label>Card-Profile</Label>
      <View style={styles.row}>
        <ProfileCard
          title="Item Name Item Name Item Name"
          rarity="epic"
          price="0"
          art={art}
        />
        <ProfileCard
          type="emote"
          title="Item Name Item Name Item Name"
          rarity="epic"
          price="0"
          art={art}
        />
        <ProfileCard
          type="name"
          title="NAME"
          name="Name"
          nameSuffix="DCL.ETH"
          price="0"
        />
      </View>
      <Label>Avatar-Card</Label>
      <View style={styles.row}>
        <AvatarCard selected />
        <AvatarCard />
      </View>
    </ScrollView>
  ),
});

registerPreview('extra/ds-cards-discover', {
  title: 'DS: Cards_Discover',
  orientation: 'portrait',
  render: () => (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Feature
        title="Experience Name 2 lines example elipsis name"
        art={art}
        jumpLabel="Jump in"
        onPress={noop}
      />
      <Feature
        title="Experience Name 2 lines example elipsis name"
        image=""
        state="Default"
        jumpLabel="Jump in"
        onPress={noop}
      />
      <View style={styles.row}>
        <DiscoverCard
          type="place"
          title="Experience Name two lines example elipsis"
          art={art}
          users="000"
          likeRate="100%"
        />
        <DiscoverCard
          type="place"
          title="Experience Name two lines example elipsis"
          image=""
          users="000"
          likeRate="100%"
        />
      </View>
      <View style={styles.row}>
        <DiscoverCard
          type="place"
          title="Experience Name two lines example elipsis"
          art={art}
          likeRate="100%"
        />
        <DiscoverCard
          type="place"
          title="Experience Name two lines example elipsis"
          art={art}
        />
      </View>
      {[art, undefined].map((fill, i) => (
        <DiscoverCard
          key={i}
          type="event"
          title="Experience Name two lines example elipsis"
          art={fill}
          image=""
          byLabel="by"
          creator="Name Creator"
          tags={
            <>
              <EventTimeTag kind="live" label="LIVE" players={0} />
              <EventBadge type="trending" label="Trending" />
            </>
          }
        />
      ))}
      <DiscoverCard
        type="backIn"
        title="Experience Name two lines example elipsis"
        art={art}
      />
      <DiscoverCard
        type="backIn"
        title="Experience Name two lines example elipsis"
        image=""
      />
      <DiscoverCard type="backIn" title="Plaza" art={art} />
      <View style={styles.wrap}>
        <DetailRow type="players" value="000" />
        <DetailRow type="likes" value="100%" />
        <DetailRow type="coords" value="-000,-000" />
        <DetailRow type="date" value="Weekly" />
        <DetailRow type="duration" value="1 Hr" />
        <DetailRow type="world" value="Aaaaaaaaaaaaaaa" />
      </View>
      <View style={styles.row}>
        <FriendCard
          name="Username"
          place="Experience Name max character"
          onPress={noop}
        />
        <FriendCard name="Username" onPress={noop} />
        <FriendCard name="Ana" place="Plaza" onPress={noop} />
      </View>
      <View style={styles.row}>
        <DiscoverCardSkeleton type="place" />
        <DiscoverCardSkeleton type="event" />
      </View>
      <View style={styles.row}>
        <DiscoverCardSkeleton type="backIn" />
        <DiscoverCardSkeleton type="category" />
      </View>
      <DiscoverCardSkeleton type="friend" />
    </ScrollView>
  ),
});

registerPreview('extra/ds-skeleton', {
  title: 'DS: Skeleton and Background',
  orientation: 'portrait',
  render: () => (
    <View style={styles.page}>
      <BrandBackground glow />
      <View style={styles.content}>
        <Skeleton width={u(100)} height={20} />
        <Skeleton width={u(100)} height={20} animation="pulse" />
        <View style={styles.light}>
          <Skeleton width={u(100)} height={20} theme="light" />
          <Skeleton
            width={u(100)}
            height={20}
            theme="light"
            animation="pulse"
          />
        </View>
      </View>
    </View>
  ),
});

registerPreview('extra/ds-friend-row', {
  title:
    'DS: FriendRow, FriendRowSkeleton and SectionCollapsible (List/Friend)',
  orientation: 'portrait',
  render: () => (
    <View style={styles.page}>
      <BrandBackground />
      <View style={styles.content}>
        <SectionCollapsible title="Online" count={2} expanded onToggle={noop}>
          <FriendRow
            name="Ana"
            place="Genesis Plaza"
            verified
            action={{ kind: 'jumpIn', label: 'Jump in', onPress: noop }}
          />
          <FriendRow
            name="Ben"
            place="Genesis Plaza"
            action={{
              kind: 'jumpIn',
              label: 'Jump in',
              disabled: true,
              onPress: noop,
            }}
          />
        </SectionCollapsible>
        <SectionCollapsible
          title="Offline"
          count={1}
          expanded={false}
          onToggle={noop}
        />
        <FriendRow name="Cleo" place="Genesis Plaza" offline />
        <FriendRow
          name="Dan"
          action={{ kind: 'addFriend', label: 'Add friend', onPress: noop }}
        />
        <FriendRow
          name="Hal"
          action={{ kind: 'pending', label: 'Pending', onPress: noop }}
        />
        <FriendRow
          name="Eve"
          action={{
            kind: 'request',
            acceptLabel: 'Accept',
            declineLabel: 'Decline',
            onAccept: noop,
            onDecline: noop,
            pressed: 'accept',
          }}
        />
        <FriendRow
          name="Fay"
          action={{ kind: 'cancel', label: 'Cancel request', onPress: noop }}
        />
        <FriendRow
          name="Gus"
          blocked
          action={{ kind: 'unblock', label: 'Unblock', onPress: noop }}
        />
        <FriendRowSkeleton />
      </View>
    </View>
  ),
});

registerPreview('extra/ds-empty-state', {
  title: 'DS: EmptyState and RarityLabel',
  orientation: 'portrait',
  render: () => (
    <View style={styles.page}>
      <BrandBackground />
      <View style={styles.content}>
        <EmptyState
          icon="search"
          title="Something went wrong"
          body="We couldn’t load the results. Please try again."
        />
        <EmptyState title="Nothing here yet" body="Find new ones in the Shop" />
        <EmptyState
          size="sm"
          icon="peopleHeart"
          title="No one nearby"
          body="Try traveling somewhere else to meet new people."
        />
        <View style={styles.wrap}>
          {RARITIES.map(rarity => (
            <RarityLabel key={rarity} rarity={rarity} label={rarity} />
          ))}
        </View>
        <View style={styles.wrap}>
          {(['edit', 'add', 'copy'] as const).map(name => (
            <Icon key={name} name={name} size={27} />
          ))}
        </View>
      </View>
    </View>
  ),
});

registerPreview('extra/ds-sheet', {
  title: 'DS: Sheet',
  orientation: 'portrait',
  render: () => (
    <View style={styles.sheetPage}>
      <Sheet height="collapsed" />
      <Sheet>
        <Label>Handle=On, Height=Hug</Label>
      </Sheet>
      <Sheet
        handle={false}
        footer={
          <>
            <Button label="Edit" tone="secondary" big onPress={noop} />
            <View style={styles.grow}>
              <Button label="Next" big fullWidth onPress={noop} />
            </View>
          </>
        }
      >
        <View style={styles.entry}>
          <AppText style={styles.entryTitle}>Choose your look</AppText>
          <View style={styles.avatars}>
            <AvatarCard selected />
            <AvatarCard />
            <AvatarCard />
            <AvatarCard />
          </View>
        </View>
      </Sheet>
    </View>
  ),
});

registerPreview('extra/ds-sheet-parts', {
  title: 'DS: Discover sheet parts',
  orientation: 'portrait',
  render: () => (
    <View style={styles.parts}>
      <SheetTitle
        title="Meta Residence Tower - Apartments in Decentraland"
        numberOfLines={2}
        favorite={{ on: false, label: 'Favorite', onPress: noop }}
      />
      <SheetTitle
        title="Genesis Plaza"
        numberOfLines={2}
        favorite={{ on: true, label: 'Favorite', onPress: noop }}
      />
      <FriendHeader
        name="Namemracte"
        tag="#1234"
        avatarBackdrop={rarityColors.unique.light}
      />
      <HeroImage notice="May download up to 120 MB of data">{art}</HeroImage>
      <View style={styles.partsStats}>
        <DetailRow type="players" value="12" />
        <Divider vertical tone="pearl" />
        <DetailRow type="likes" value="95%" />
        <Divider vertical tone="pearl" />
        <DetailRow type="coords" value="52,-52" />
      </View>
      <Divider tone="white30" />
      <Description
        label="Description"
        text="The first tower of the city. More at https://example.com/tower"
      />
      <Divider />
      <EventDateRow
        day="Mon, Jan 19."
        time="04:10pm to 06:10pm (UTC-3)"
        calendarLabel="Add to calendar"
        onAddToCalendar={noop}
      />
      <EventVenueRow
        venue="DCL Japan Lab beta"
        location="(37,-4)"
        jumpInLabel="Jump in"
        onJumpIn={noop}
      />
      <DataNotice message="May download up to 120 MB of data" />
      <View style={styles.partsScrims}>
        {[false, true].map(strong => (
          <View key={String(strong)} style={styles.partsScrim}>
            <Label>{strong ? 'Scrim strong' : 'Scrim'}</Label>
            <Scrim strong={strong} />
          </View>
        ))}
      </View>
    </View>
  ),
});

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paleBlack },
  content: { padding: u(16), gap: u(14) },
  label: { color: colors.snow },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: u(10) },
  row: { flexDirection: 'row', gap: u(16) },
  swatch: {
    width: u(30),
    height: u(30),
    borderRadius: u(6),
    overflow: 'hidden',
  },
  card: { width: u(96) },
  light: { gap: u(14), padding: u(10), backgroundColor: colors.snow },
  sheetPage: {
    flex: 1,
    justifyContent: 'flex-end',
    gap: u(16),
    backgroundColor: colors.paleBlack,
  },
  grow: { flex: 1 },
  parts: {
    flex: 1,
    gap: space.lg,
    padding: space['2xl'],
    backgroundColor: colors.purple500,
  },
  partsStats: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  partsScrims: { flexDirection: 'row', gap: space.lg },
  partsScrim: { flex: 1, padding: space.lg },
  entry: { gap: u(20) },
  entryTitle: {
    fontFamily: fonts.bold,
    fontSize: u(18),
    color: colors.snow,
    textAlign: 'center',
  },
  avatars: { flexDirection: 'row', gap: u(12), overflow: 'hidden' },
  otpEmail: { fontFamily: fonts.semibold, fontSize: u(13), color: colors.snow },
});

for (const state of ['default', 'loading', 'claimed'] as ClaimState[]) {
  registerPreview(`extra/ds-claim-${state}`, {
    title: `DS: Modal/Claim ${state}`,
    orientation: 'portrait',
    render: () => (
      <View style={styles.page}>
        <BrandBackground />
        <ClaimDialog
          visible
          state={state}
          title="You’re all set"
          body="Your email has been verified. Enjoy the free wearable!"
          reward={claimReward}
          buttonLabel={
            state === 'default'
              ? 'Claim reward'
              : state === 'loading'
              ? 'Claiming'
              : 'Claimed'
          }
          continueLabel="Tap to continue"
          onClaim={noop}
          onRequestClose={noop}
        />
      </View>
    ),
  });
}

// `resent`: Default right after a resend, with `Message-CodeResent` Disable's countdown.
for (const [id, state] of [
  ['default', 'default'],
  ['verifying', 'verifying'],
  ['error', 'error'],
  ['resent', 'default'],
] as [string, OtpState][]) {
  registerPreview(`extra/ds-otp-${id}`, {
    title: `DS: MOdal-OTP ${id}`,
    orientation: 'portrait',
    render: () => (
      <View style={styles.page}>
        <BrandBackground />
        <OtpDialog
          visible
          state={state}
          title="Enter verification code"
          body={
            <>
              One time password sent to{' '}
              <AppText style={styles.otpEmail}>your@email.com</AppText>. Please
              enter the code below to complete verification.
            </>
          }
          code={state === 'default' ? '' : '111111'}
          onChangeCode={noop}
          codeLabel="Verification code"
          errorMessage="The code is invalid or expired. Please resend code."
          verifyingLabel="Verifying..."
          resendPrompt="Didn’t get an email?"
          resendLabel={id === 'resent' ? '00:30' : 'Resend Code'}
          resendDisabled={id === 'resent'}
          onResend={noop}
          onRequestClose={noop}
        />
      </View>
    ),
  });
}
