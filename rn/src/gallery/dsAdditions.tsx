// Design System Mobile components added on 2026-11-17: Button/SeeMore, Button/ProfileLink,
// Profile/Attribute, Icon/Profile, Menu/NavItem, Settings/Row, Input/Username and Modal/Special;
// Loader/Logo, Image Not Found, Background/Avatar, Tooltip, Alert and Notification on
// 2026-11-25; Badge-DCL, Badge-Small, Badge-ProfileRow and Bar on 2026-11-27; Chat/Message,
// NameChat, Input/Chat and the Button/HUD badge on 2026-11-30; Chat/Header, Chat/MentionList,
// Button/Send, the Tooltip sizes and Emote/Name on 2026-12-01; Loader/Bar and the Loading/Title and
// Backpack/Premium Title text styles on 2026-12-02; Accordion, Credits/Pack, Credits/Image,
// Modal/CreditsPurchase and the Credits/Amount text style on 2026-12-03; Streak/Day, Streak/Panel
// and Streak/Reward on 2026-12-08; Notifications (with its skeleton, not in Figma) on 2026-12-15,
// and its State=InGame on 2026-12-16; the loading screen's Tip, ByLine, CoverImage and LoaderBar's
// caption and value on 2026-12-15. ChatBox (the chat window of the chat file, not in the design
// system) on 2026-12-16.
import { useState } from 'react';
import { Image, ScrollView, StyleSheet, View, ViewStyle } from 'react-native';
import {
  Accordion,
  CreditsPack,
  CreditsPurchaseDialog,
  Alert,
  AppText,
  AvatarBackground,
  BadgeBar,
  BadgeDCL,
  BadgeProfileRow,
  BadgeSmall,
  BrandBackground,
  Button,
  ByLine,
  CoverImage,
  ButtonProfileLink,
  ButtonSeeMore,
  ChatBox,
  ChatHeader,
  ChatMessage,
  EmoteName,
  HudCircleButton,
  InputChat,
  MentionList,
  CommandList,
  NameChat,
  IconProfile,
  ImageNotFound,
  InputUsername,
  LoaderBar,
  LogoLoader,
  MenuNavItem,
  ModalSpecial,
  Notification,
  NotificationRow,
  NotificationRowSkeleton,
  ProfileAttribute,
  ProfileIconType,
  ScrollFade,
  SendButton,
  SettingsRow,
  Slider,
  RewardTag,
  StreakDay,
  StreakDialog,
  StreakPanel,
  StreakReward,
  radius,
  color,
  colors,
  space,
  Switch,
  Tip,
  Tooltip,
  u,
} from '@dcl/ui-native';
import type {
  ChatCommand,
  ChatMessageType,
  Rarity,
  StreakDayState,
  TooltipArrow,
  TooltipSize,
} from '@dcl/ui-native';
import { mockArt } from '../discover/Thumb';
import { registerPreview } from './registry';

const media = require('./assets/modal-special-media.jpg');
const rewardArt = require('../assets/claim-reward.webp');
const badgeArt = require('./assets/badge-explorer-bronze.png');
const noop = () => {};
const PROFILE_TYPES: ProfileIconType[] = [
  'Gender',
  'Country',
  'Birthday',
  'Pronouns',
  'Relationship',
  'SexOrientation',
  'Language',
  'Profession',
  'Hobbies',
  'RealName',
  'EmploymentStatus',
];

function Additions() {
  const [on, setOn] = useState(true);
  const [volume, setVolume] = useState(100);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.row}>
        <ButtonSeeMore onPress={noop} />
        <ButtonSeeMore expanded onPress={noop} />
        <ButtonSeeMore disabled onPress={noop} />
      </View>
      <View style={styles.row}>
        <ButtonProfileLink label="Link" onPress={noop} />
        <ButtonProfileLink label="Link" onPress={noop} onRemove={noop} />
      </View>
      <View style={styles.row}>
        {PROFILE_TYPES.map(type => (
          <IconProfile key={type} type={type} />
        ))}
      </View>
      <ScrollFade edge="Both">
        <ScrollView horizontal contentContainerStyle={styles.fadeRow}>
          {PROFILE_TYPES.map(type => (
            <View key={type} style={styles.tile} />
          ))}
        </ScrollView>
      </ScrollFade>
      <View style={styles.row}>
        <ProfileAttribute icon="Country" title="Country" value="Argentina" />
        <ProfileAttribute icon="Language" title="Language" value="Spanish" />
      </View>
      <View>
        <MenuNavItem label="Label" onPress={noop} />
        <MenuNavItem label="Label" selected onPress={noop} />
        <MenuNavItem label="Label" size="Small" onPress={noop} />
        <MenuNavItem label="Label" size="Small" selected onPress={noop} />
      </View>
      <View>
        <SettingsRow
          label="Label"
          control={<Switch label="Label" value={on} onChange={setOn} />}
        />
        <SettingsRow
          type="SwitchDescription"
          label="Label"
          description="Adjusts graphics automatically for optimal performance."
          control={<Switch label="Label" value={on} onChange={setOn} />}
        />
        <SettingsRow
          type="Slider"
          label="Label"
          value={`${volume}%`}
          control={
            <Slider
              label="Label"
              value={volume}
              onChange={setVolume}
              showLabel={false}
            />
          }
        />
      </View>
      <InputUsername
        label="Username"
        uniqueName
        tab="Unique"
        onTabChange={noop}
        uniqueTabLabel="Unique name"
        nameTabLabel="Non-unique username"
        names={['Name']}
        picked="Name"
        onPick={noop}
        value=""
        onChangeText={noop}
      />
      <InputUsername
        label="Username"
        uniqueName={false}
        tab="Name"
        onTabChange={noop}
        uniqueTabLabel="Unique name"
        nameTabLabel="Non-unique username"
        names={[]}
        picked={null}
        onPick={noop}
        value="username"
        onChangeText={noop}
        suffix="#1234"
        maxLength={15}
      />
      <View style={styles.row}>
        <LogoLoader accessibilityLabel="Loading" />
        <View style={styles.notFound}>
          <ImageNotFound />
        </View>
        <View style={styles.spotlight}>
          <AvatarBackground />
        </View>
      </View>
    </ScrollView>
  );
}

registerPreview('extra/ds-figma-additions', {
  title: 'DS: components added from Figma',
  orientation: 'portrait',
  render: () => (
    <View style={styles.page}>
      <BrandBackground />
      <Additions />
    </View>
  ),
});

registerPreview('extra/ds-modal-special', {
  title: 'DS: Modal/Special',
  orientation: 'portrait',
  notes: 'state=custom: Type=Custom with a caller-built layout',
  render: state => (
    <View style={styles.page}>
      <BrandBackground />
      {state === 'custom' ? (
        <ModalSpecial type="custom" visible onRequestClose={noop}>
          <View style={styles.custom}>
            <AppText variant="Modal/Special Title" style={styles.customTitle}>
              Season Pass is live
            </AppText>
            <Button label="See rewards" onPress={noop} fullWidth />
          </View>
        </ModalSpecial>
      ) : (
        <ModalSpecial
          visible
          media={<Image source={media} style={styles.media} />}
          title="Unlock the full experience"
          body="Add email to unlock Decentraland across devices and claim an"
          highlight="exclusive Wearable."
          primaryLabel="Add email"
          onPrimary={noop}
          secondaryLabel="Maybe later"
          onSecondary={noop}
          onRequestClose={noop}
        />
      )}
    </View>
  ),
});

registerPreview('extra/ds-tooltip', {
  title: 'DS: Tooltip',
  orientation: 'portrait',
  render: () => (
    <ScrollView
      style={styles.tooltipPage}
      contentContainerStyle={styles.tooltips}
    >
      <Tooltip text="Tap Chat to talk with others" />
      <Tooltip text="Hold the jump button longer to jump higher, and tap it again in the air to double jump." />
      <Tooltip arrow="left" text="Chat" style={styles.tooltipLeft} />
      <Tooltip arrow="top" text="Menu" />
      <Tooltip arrow="right" text="Emotes" />
      <Tooltip arrow="bottom" text="Map" />
      <Tooltip text="Open the backpack to change what you wear" />
      <Tooltip size="large" text="Tap Chat to talk with others" />
      <Tooltip
        arrow="left"
        size="small"
        text="Chat"
        style={styles.tooltipLeft}
      />
      <Tooltip arrow="top" size="small" text="Menu" />
    </ScrollView>
  ),
});

const TOOLTIP_FRAMES: [string, TooltipArrow, TooltipSize, string?][] = [
  ['1163-4', 'none', 'small'],
  ['1252-13', 'none', 'large'],
  ['1163-6', 'left', 'large'],
  ['1163-9', 'top', 'large'],
  ['1163-12', 'right', 'large'],
  ['1163-15', 'bottom', 'large'],
  ['1252-15', 'left', 'small'],
  ['1252-18', 'top', 'small'],
  ['1252-21', 'right', 'small'],
  ['1252-24', 'bottom', 'small'],
  ['102-1278', 'left', 'small', 'Exit focus mode'],
];

const tooltipPad: Record<Exclude<TooltipArrow, 'none'>, ViewStyle> = {
  left: { paddingLeft: space['14'] },
  top: { paddingTop: space['14'] },
  right: { paddingRight: space['14'] },
  bottom: { paddingBottom: space['14'] },
};

// One preview per Figma `Tooltip` variant (1163:18) and the Focus Mode instance (99:1140), at the frame's top-left with room for the arrow.
for (const [node, arrow, size, text = 'Text'] of TOOLTIP_FRAMES) {
  const pad = arrow === 'none' ? undefined : tooltipPad[arrow];
  registerPreview(`extra/ds-tooltip__${node}`, {
    title: `DS: Tooltip, arrow ${arrow}, ${size} (${node.replace('-', ':')})`,
    orientation: 'portrait',
    render: () => (
      <View style={[styles.tooltipFrame, pad]}>
        <Tooltip text={text} arrow={arrow} size={size} />
      </View>
    ),
  });
}

registerPreview('extra/ds-alert', {
  title: 'DS: Alert and Notification',
  orientation: 'portrait',
  render: () => (
    <View style={styles.page}>
      <BrandBackground />
      <ScrollView contentContainerStyle={styles.alerts}>
        <Notification
          title="Unlock the full experience"
          body="Add email to play across mobile and desktop, and claim an exclusive Wearable."
          actionLabel="Add email"
          onAction={noop}
        />
        <Alert lead="Reward claim failed." message="Try again." />
        <Alert
          lead="Reward claim failed."
          message="Check your connection and try again."
        />
        <Alert background="translucent" message="Device no longer supported" />
      </ScrollView>
    </View>
  ),
});

registerPreview('extra/ds-notifications', {
  title: 'DS: Notifications rows and skeleton',
  orientation: 'landscape',
  notes: 'No pictures: the thumbnails show their fallbacks',
  render: () => (
    <View style={styles.page}>
      <BrandBackground />
      <View style={styles.notifications}>
        {[false, true].map(read => (
          <View key={String(read)} style={styles.notificationColumn}>
            <NotificationRow
              title="Ana"
              body="Accepted your friend request"
              date="5m ago"
              read={read}
              onPress={noop}
            />
            <NotificationRow
              kind="event"
              title="Genesis Plaza Party"
              body="Event started!"
              date="Yesterday"
              read={read}
              onPress={noop}
            />
            <NotificationRow
              kind="item"
              title="New Item Received"
              body="Blue Hoodie"
              date="2 days ago"
              read={read}
              onPress={noop}
            />
            {read ? (
              <NotificationRowSkeleton />
            ) : (
              <NotificationRow
                body="Voting has ended"
                date="3 days ago"
                onPress={noop}
              />
            )}
          </View>
        ))}
      </View>
    </View>
  ),
});

registerPreview('extra/ds-notifications-ingame', {
  title: 'DS: Notifications InGame',
  orientation: 'landscape',
  notes:
    'State=InGame, the HUD toast; no pictures: the thumbnails show their fallbacks',
  render: () => (
    <View style={styles.page}>
      <BrandBackground />
      <View style={styles.inGame}>
        <NotificationRow
          title="Ana"
          body="Accepted your friend request"
          date="Just now"
          inGame
          onPress={noop}
        />
        <NotificationRow
          kind="event"
          title="Genesis Plaza Party"
          body="Event started!"
          date="Just now"
          inGame
          onPress={noop}
        />
        <NotificationRow
          kind="item"
          title="New Item Received"
          body="Blue Hoodie"
          date="Just now"
          inGame
          onPress={noop}
        />
        <NotificationRow
          body="Voting has ended"
          date="Just now"
          inGame
          onPress={noop}
        />
      </View>
    </View>
  ),
});

registerPreview('extra/ds-badges', {
  title: 'DS: Badges',
  orientation: 'landscape',
  render: () => (
    <View style={styles.page}>
      <BrandBackground />
      <ScrollView contentContainerStyle={styles.badges}>
        <View style={styles.row}>
          <BadgeProfileRow image={badgeArt} selected />
          <BadgeProfileRow image={badgeArt} />
          <BadgeProfileRow />
          <BadgeSmall image={badgeArt} />
          <BadgeSmall image={badgeArt} state="selected" />
          <BadgeSmall image={badgeArt} state="disabled" />
        </View>
        <View style={styles.row}>
          <BadgeDCL image={badgeArt} name="Traveler bronze" progress={0} />
          <BadgeDCL image={badgeArt} name="Traveler bronze" progress={0.4} />
          <BadgeDCL
            image={badgeArt}
            name="Traveler bronze"
            date="Jan. 2024"
            state="selected"
          />
          <BadgeDCL
            image={badgeArt}
            name="Traveler bronze"
            progress={0}
            state="disabled"
          />
          <BadgeDCL
            image={badgeArt}
            name="Traveler bronze"
            date="Jan. 2024"
            state="disabled"
          />
        </View>
        <View style={styles.row}>
          <BadgeBar value={0} />
          <BadgeBar value={0.4} />
          <BadgeBar value={1} />
        </View>
      </ScrollView>
    </View>
  ),
});

const chatText =
  'Hey! Is anyone heading to the Genesis Plaza event tonight? Meet me by the fountain.';
const commands = ['/goto', '/help', '/emote'];
const systemMessages: [ChatMessageType, string][] = [
  ['systemInfo', 'Type /help for available commands.'],
  ['systemAlert', 'Unknown command. Type /help'],
  ['systemSuccess', 'You have been teleported.'],
];
const helpCommands: ChatCommand[] = [
  {
    name: '/goto',
    description: 'Travel to a location.',
    example: 'Example: /goto 0,0',
  },
  {
    name: '/world',
    description: 'Travel to a World.',
    example: 'Example: /world world-name',
  },
  { name: '/reload', description: 'Reload your current scene.' },
];
const other = { name: 'NamePlayer', type: 'claimed' } as const;
const mentions = [
  { name: 'PlayerName', tag: '#edea' },
  { name: 'PlayerName', tag: '#1a2b' },
  { name: 'PlayerName', tag: '#77fc' },
];
const own = { name: 'You', tag: '#edea' } as const;

function ChatInputs() {
  const [small, setSmall] = useState('');
  const [large, setLarge] = useState('');
  return (
    <>
      <InputChat
        value={small}
        onChangeText={setSmall}
        onSend={noop}
        placeholder="Write a message"
        sendLabel="Send"
        style={styles.chatSmall}
      />
      <InputChat
        size="large"
        value={large}
        onChangeText={setLarge}
        onSend={noop}
        placeholder="Write a message"
        sendLabel="Send"
        style={styles.chatLarge}
      />
    </>
  );
}

registerPreview('extra/ds-chat', {
  title: 'DS: Chat',
  orientation: 'landscape',
  render: () => (
    <View style={[styles.page, styles.chatPage]}>
      <ScrollView contentContainerStyle={styles.chat}>
        <View style={styles.row}>
          <HudCircleButton
            icon="chat"
            label="Chat"
            size={33}
            onPress={noop}
            badge
          />
          <HudCircleButton
            icon="chat"
            activeIcon="chatFilled"
            label="Chat"
            size={33}
            onPress={noop}
            active
            badge
          />
          <HudCircleButton
            icon="chat"
            activeIcon="chatFilled"
            label="Chat"
            size={44}
            onPress={noop}
            active
            badge
          />
          <NameChat name="NameLongExample" tag="#edea" />
          <NameChat name="NamePlayer" type="claimed" />
          <NameChat name="NamePlayer" type="foundation" />
          <NameChat name="NamePlayer" type="foundation" size="big" />
        </View>
        <ChatInputs />
        <View style={styles.row}>
          <SendButton label="Send" onPress={noop} />
          <SendButton label="Send" onPress={noop} disabled />
          <SendButton label="Send" onPress={noop} size="large" />
          <SendButton label="Send" onPress={noop} size="large" disabled />
        </View>
        <View style={styles.chatRow}>
          <View style={styles.headers}>
            <View style={styles.chatSmall}>
              <ChatHeader title="Nearby" />
            </View>
            <View style={styles.headerBig}>
              <ChatHeader title="Nearby" size="big" />
            </View>
            {(
              [
                'focusLandscape',
                'focusPortrait',
                'focusPortraitCollapsed',
              ] as const
            ).map(type => (
              <View key={type} style={styles.headerBig}>
                <ChatHeader
                  title="Nearby"
                  actionLabel="Collapse"
                  onAction={noop}
                  type={type}
                />
              </View>
            ))}
          </View>
          <View style={styles.strip}>
            <ChatHeader
              title="Nearby"
              actionLabel="Expand"
              onAction={noop}
              type="focusLandscapeCollapsed"
            />
          </View>
        </View>
        <View style={styles.chatRow}>
          <View style={styles.mentionSmall}>
            <MentionList items={mentions} selected={1} onSelect={noop} />
          </View>
          <View style={styles.headerBig}>
            <MentionList
              items={mentions}
              selected={1}
              onSelect={noop}
              size="big"
            />
          </View>
        </View>
        <View style={styles.chatRow}>
          <View style={styles.mentionSmall}>
            <CommandList items={commands} selected={1} onSelect={noop} />
          </View>
          <View style={styles.headerBig}>
            <CommandList
              items={commands}
              selected={1}
              onSelect={noop}
              size="big"
            />
          </View>
        </View>
        {(['inGame', 'chatOpen', 'typing'] as const).map(context => (
          <View key={context} style={styles.chatRow}>
            <ChatMessage sender={other} message={chatText} context={context} />
            <ChatMessage
              sender={own}
              message={chatText}
              type="own"
              context={context}
            />
            <ChatMessage
              sender={{ name: 'PlayerName', tag: '#edea' }}
              mention="@PlayerName"
              message={chatText}
              type="mention"
              context={context}
            />
            {systemMessages.map(([type, message]) => (
              <ChatMessage
                key={type}
                message={message}
                type={type}
                context={context}
              />
            ))}
            <ChatMessage
              message="Available commands"
              commands={helpCommands}
              type="commandList"
              context={context}
            />
          </View>
        ))}
        <View style={styles.chatRow}>
          <ChatBox
            title="Nearby"
            style={styles.chatBox}
            field={
              <InputChat
                value=""
                onChangeText={noop}
                onSend={noop}
                placeholder="Message Nearby…"
                sendLabel="Send"
                editable={false}
              />
            }
          >
            <ChatMessage
              sender={other}
              message={[
                { text: 'Meet me at ' },
                { text: '12,45', kind: 'link', onPress: noop },
              ]}
              context="chatOpen"
            />
            <ChatMessage
              sender={{ name: 'PlayerName', tag: '#edea' }}
              message={[
                { text: '@PlayerName', kind: 'mention' },
                { text: ' Hey! Is anyone heading to the Genesis Plaza?' },
              ]}
              type="mention"
              context="chatOpen"
            />
          </ChatBox>
          <ChatBox title="Nearby" big style={styles.chatBox}>
            <ChatMessage
              sender={other}
              message="Hey! Is anyone heading to the Genesis Plaza event tonight?"
              context="vertical"
              size="big"
            />
          </ChatBox>
          <ChatBox
            typing
            style={styles.chatBoxTyping}
            suggestions={
              <CommandList items={commands} selected={1} onSelect={noop} />
            }
          >
            <ChatMessage
              sender={own}
              message={chatText}
              type="own"
              context="typing"
              fill
            />
          </ChatBox>
        </View>
        <View style={styles.vertical}>
          <ChatMessage
            sender={other}
            message={chatText}
            context="vertical"
            size="big"
          />
          <ChatMessage
            sender={{ name: 'PlayerName', tag: '#edea' }}
            mention="@PlayerName"
            message={chatText}
            type="mention"
            context="vertical"
            size="big"
          />
          {systemMessages.map(([type, message]) => (
            <ChatMessage
              key={type}
              message={message}
              type={type}
              context="vertical"
              size="big"
            />
          ))}
          <ChatMessage
            message="Available commands"
            commands={helpCommands}
            type="commandList"
            context="vertical"
            size="big"
          />
        </View>
      </ScrollView>
    </View>
  ),
});

const RARITIES: Exclude<Rarity, 'base'>[] = [
  'common',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'exotic',
  'mythic',
  'unique',
];

registerPreview('extra/ds-emote-name', {
  title: 'DS: Emote name',
  orientation: 'portrait',
  render: () => (
    <ScrollView style={styles.chatPage} contentContainerStyle={styles.emotes}>
      {RARITIES.map(rarity => (
        <EmoteName key={rarity} name="Dance of the fountain" rarity={rarity} />
      ))}
      <EmoteName name="amamamamamamamamamamamamamamam" rarity="legendary" />
    </ScrollView>
  ),
});

registerPreview('extra/ds-loading', {
  title: 'DS: Loading bar and titles',
  orientation: 'landscape',
  render: () => (
    <ScrollView style={styles.chatPage} contentContainerStyle={styles.emotes}>
      <AppText variant="Loading/Title">Genesis Plaza</AppText>
      <ByLine label="By" name="Decentraland Foundation" variant="emphasis" />
      <ByLine label="By" name="Decentraland Foundation" />
      <ByLine label="by" name="Decentraland Foundation" variant="pill" />
      <View style={styles.tips}>
        <Tip
          icon="menuEmote"
          text="Use Emotes to wave, react, or celebrate. Tap the Emote icon to open the Emote Wheel."
        />
        <Tip
          icon="menuFriends"
          text="Add friends so you can find each other again. Open profile and tap “Add Friend”."
        />
        <Tip
          icon="menuChatDm"
          text="Open the chat and start a conversation with people nearby."
        />
      </View>
      <LoaderBar progress={0} />
      <LoaderBar progress={0.575} />
      <LoaderBar progress={1} />
      <LoaderBar
        progress={0.1}
        caption="00/00 resources at 0.10 mb/s"
        value="10%"
      />
      <AppText variant="Backpack/Premium Title" style={styles.premiumTitle}>
        Recommended for you
      </AppText>
    </ScrollView>
  ),
});

registerPreview('extra/ds-cover-image', {
  title: 'DS: Loading cover background (with a picture, without one)',
  orientation: 'landscape',
  render: () => (
    <View style={styles.covers}>
      <View style={styles.cover}>
        <CoverImage art={mockArt('mock:0')} />
      </View>
      <View style={styles.cover}>
        <CoverImage />
      </View>
    </View>
  ),
});

registerPreview('extra/ds-credits', {
  title: 'DS: Credits packs and FAQ',
  orientation: 'portrait',
  render: () => <CreditsPreview />,
});

function CreditsPreview() {
  const [open, setOpen] = useState(true);
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.credits}>
      <BrandBackground />
      <CreditsPack amount="260" price="$24.99" image="large" onPress={noop} />
      <CreditsPack amount="100" price="$9.99" image="medium" onPress={noop} />
      <CreditsPack amount="40" price="$4.99" image="small" onPress={noop} />
      <CreditsPack amount="225" price="$19.99" image="chest" onPress={noop} />
      <Accordion
        question="What are Credits?"
        answer="Credits are a limited digital in-app utility bought with real money via Apple In-App Purchases. You can use them to acquire digital content like Wearables and Emotes in the iOS App."
        expanded={open}
        onToggle={() => setOpen(!open)}
      />
      <Accordion
        question="Can Credits be refunded?"
        answer=""
        expanded={false}
        onToggle={noop}
      />
    </ScrollView>
  );
}

registerPreview('extra/ds-credits-purchase', {
  title: 'DS: Modal/CreditsPurchase',
  orientation: 'portrait',
  render: () => (
    <View style={styles.page}>
      <BrandBackground />
      <CreditsPurchaseDialog
        visible
        title={'Purchase\nSuccessful'}
        amount="Credits x10"
        continueLabel="Tap to continue"
        onRequestClose={noop}
      />
    </View>
  ),
});

const STREAK_DEFAULT: StreakDayState[] = [
  { state: 'current' },
  { state: 'empty' },
  { reward: true, state: 'empty' },
  { state: 'empty' },
  { state: 'empty' },
  { state: 'empty' },
  { reward: true, state: 'empty' },
];

const STREAK_DAYS: StreakDayState[] = [
  { state: 'empty' },
  { state: 'current' },
  { state: 'completed' },
  { reward: true, state: 'empty' },
  { reward: true, state: 'current' },
  { reward: true, state: 'current-completed' },
  { reward: true, state: 'claimed' },
  { reward: true, state: 'completed-claimed' },
];

const STREAK_COMPLETED: StreakDayState[] = [1, 2, 3, 4, 5, 6, 7].map(day =>
  day === 3 || day === 7
    ? { reward: true, state: 'completed-claimed' }
    : { state: 'completed' },
);

registerPreview('extra/ds-streak-dialog', {
  title: 'DS: Streak dialog',
  orientation: 'portrait',
  notes:
    'state=claimed|error: the claim done (Tap to continue) or failed. Figma 7-Day-Streak, Modal-Welcome.',
  render: state => (
    <View style={styles.page}>
      <BrandBackground />
      <StreakDialog
        visible
        title={state ? 'Claim your Day 3 reward!' : 'Light up your streak'}
        body={state ? undefined : 'Jump in daily for 7 days to {highlight}'}
        highlight="unlock 2 rewards"
        rewards={[rewardArt]}
        rewardClaimed={state === 'claimed'}
        tag="Exclusive reward"
        days={state === 'claimed' ? STREAK_COMPLETED : STREAK_DEFAULT}
        completed={state === 'claimed'}
        footer="A day counts when you jump into an experience."
        footerNote={
          state
            ? undefined
            : 'Finish setting up your account to claim your rewards.'
        }
        error={
          state === 'error'
            ? { lead: 'Reward claim failed.', message: 'Try again.' }
            : undefined
        }
        button={
          state
            ? {
                label: state === 'claimed' ? 'Claimed' : 'Claim',
                tone: 'claim',
                disabled: state === 'claimed',
                onPress: noop,
              }
            : { label: 'Let’s go!', tone: 'primary', onPress: noop }
        }
        continueLabel={state === 'claimed' ? 'Tap to continue' : undefined}
        onRequestClose={noop}
      />
    </View>
  ),
});

registerPreview('extra/ds-streak', {
  title: 'DS: Streak',
  orientation: 'portrait',
  render: () => (
    <ScrollView style={styles.page} contentContainerStyle={styles.streak}>
      <BrandBackground />
      <StreakPanel days={STREAK_DEFAULT} />
      <StreakPanel days={STREAK_COMPLETED} state="completed" />
      <StreakPanel days={STREAK_DEFAULT} width={u(280)} />
      <RewardTag label="Exclusive reward" />
      <View style={styles.streakDays}>
        {STREAK_DAYS.map((d, i) => (
          <StreakDay key={i} {...d} day={i + 1} />
        ))}
      </View>
      <View style={styles.row}>
        <StreakReward size={u(120)} />
        <StreakReward state="claimed" size={u(120)} />
      </View>
    </ScrollView>
  ),
});

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: {
    paddingHorizontal: space['2xl'],
    paddingVertical: space.xl,
    gap: space.xl,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.lg,
  },
  fadeRow: { gap: space.xs },
  badges: { padding: space.xl, gap: space.xl },
  notFound: { width: u(147), height: u(78) },
  spotlight: { width: u(160), height: u(172) },
  tile: {
    width: u(40),
    height: u(40),
    borderRadius: radius.lg,
    backgroundColor: color.action.selected,
  },
  media: { width: u(344), height: u(274), marginTop: -u(9.5) },
  custom: {
    flex: 1,
    justifyContent: 'flex-end',
    gap: space['54'],
    paddingHorizontal: space['50'],
    paddingBottom: space['40'],
  },
  customTitle: { color: color.text.primary, textAlign: 'center' },
  tooltipPage: { flex: 1, backgroundColor: color.background.elevated },
  tooltips: { padding: space['2xl'], gap: space['2xl'] },
  tooltipLeft: { marginLeft: space.lg },
  tooltipFrame: {
    alignSelf: 'flex-start',
    backgroundColor: colors.paleBlack,
  },
  alerts: { padding: space['2xl'], gap: space.xl },
  notifications: { flexDirection: 'row', padding: space.xl, gap: space.xl },
  notificationColumn: { width: u(264), gap: space.md },
  inGame: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: space.xl,
    gap: space.xl,
  },
  chatPage: { backgroundColor: color.background.elevated },
  chat: { padding: space.xl, gap: space.xl },
  chatRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.lg },
  chatSmall: { width: u(217) },
  chatLarge: { width: u(312) },
  vertical: { width: u(312), gap: space.lg },
  headers: { gap: space.lg },
  headerBig: { width: u(336) },
  strip: { height: u(180), width: u(60) },
  mentionSmall: { width: u(360) },
  chatBox: { width: u(225) },
  chatBoxTyping: { width: u(360), height: u(118) },
  emotes: { padding: space['2xl'], gap: space.lg },
  premiumTitle: { color: colors.lavenderLight },
  tips: { width: u(300), gap: space.lg },
  covers: { flex: 1, flexDirection: 'row' },
  cover: { flex: 1 },
  credits: { padding: space['2xl'], gap: space['2xl'] },
  streak: { padding: space['2xl'], gap: space['64'], alignItems: 'center' },
  streakDays: { flexDirection: 'row', flexWrap: 'wrap', gap: space['40'] },
});
