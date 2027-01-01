import { ComponentProps } from 'react';
import {
  ActionSquareButton,
  Alert,
  BadgeDCL,
  BottomSheet,
  ChatBox,
  ChatHeader,
  ChatMessage,
  Checkbox,
  Chip,
  EventBadge,
  EventTimeTag,
  Header,
  Dialog,
  Dropdown,
  EmoteName,
  LoaderBar,
  Accordion,
  CreditsPack,
  EmptyState,
  HudCircleButton,
  InputChat,
  LinkRow,
  MentionList,
  CommandList,
  Notification,
  PageDots,
  SnapCarousel,
  ProgressBar,
  SearchField,
  SectionCollapsible,
  SendButton,
  Skeleton,
  Slider,
  Switch,
  TextField,
  ToastBubble,
  space,
} from '@dcl/ui-native';

const noop = () => {};

/** One small example props object per new component, for the gallery. Controlled values are static. */
export const demos = {
  Switch: {
    value: true,
    label: 'Dynamic Graphics',
    onChange: noop,
  } satisfies ComponentProps<typeof Switch>,
  Slider: {
    label: 'General',
    value: 70,
    onChange: noop,
  } satisfies ComponentProps<typeof Slider>,
  Dropdown: {
    label: 'App Language',
    value: 'en',
    options: [
      { value: 'en', label: 'English' },
      { value: 'es', label: 'Espanol' },
      { value: 'pt', label: 'Portugues (Brasil)' },
    ],
    helper: 'Changes the Decentraland interface language.',
    onChange: noop,
  } satisfies ComponentProps<typeof Dropdown>,
  TextField: {
    label: 'Link title',
    value: 'Insta',
    placeholder: 'e.g. Instagram',
    maxLength: 15,
    showCounter: true,
    onChangeText: noop,
    onClear: noop,
  } satisfies ComponentProps<typeof TextField>,
  SearchField: {
    value: 'Casa',
    placeholder: 'Search',
    onChangeText: noop,
    onBack: noop,
  } satisfies ComponentProps<typeof SearchField>,
  Dialog: {
    visible: true,
    icon: 'alert',
    title: 'Leave without saving?',
    body: "You'll lose any unsaved changes.",
    buttons: [
      { label: 'LEAVE', tone: 'secondary', onPress: noop },
      { label: 'STAY', onPress: noop },
    ],
    onRequestClose: noop,
  } satisfies ComponentProps<typeof Dialog>,
  Toast: {
    message: 'Version copied to clipboard',
    icon: 'check',
  } satisfies ComponentProps<typeof ToastBubble>,
  BottomSheet: {
    snap: 'half',
    onSnapChange: noop,
    containerHeight: 640,
  } satisfies ComponentProps<typeof BottomSheet>,
  Skeleton: { width: 147, height: 77, radius: 8 } satisfies ComponentProps<
    typeof Skeleton
  >,
  EmptyState: {
    icon: 'wifiOff',
    title: 'Connection lost',
    body: 'Check your internet and try again.',
    actionLabel: 'RETRY',
    onAction: noop,
  } satisfies ComponentProps<typeof EmptyState>,
  EventTimeTag: {
    kind: 'live',
    label: 'Live',
    players: 12,
  } satisfies ComponentProps<typeof EventTimeTag>,
  EventBadge: {
    type: 'trending',
    label: 'Trending',
  } satisfies ComponentProps<typeof EventBadge>,
  Checkbox: {
    checked: true,
    label: 'I have read and accept the Terms of Service.',
    onChange: noop,
  } satisfies ComponentProps<typeof Checkbox>,
  Header: {
    title: 'Backpack',
    onSearch: noop,
    credits: { amount: 0, onPress: noop },
  } satisfies ComponentProps<typeof Header>,
  Chip: {
    label: 'Instagram',
    icon: 'link',
    onPress: noop,
    onRemove: noop,
  } satisfies ComponentProps<typeof Chip>,
  ProgressBar: {
    value: 0.5,
    label: 'Current Cache Size',
  } satisfies ComponentProps<typeof ProgressBar>,
  SectionCollapsible: {
    title: 'ONLINE',
    count: 2,
    expanded: false,
    onToggle: noop,
  } satisfies ComponentProps<typeof SectionCollapsible>,
  LinkRow: {
    label: 'Privacy Policy',
    external: true,
    onPress: noop,
  } satisfies ComponentProps<typeof LinkRow>,
  Alert: {
    message: 'Device no longer supported',
    background: 'translucent',
  } satisfies ComponentProps<typeof Alert>,
  Notification: {
    title: 'Unlock the full experience',
    body: 'Add email to play across mobile and desktop, and claim an exclusive Wearable.',
    actionLabel: 'Add email',
    onAction: noop,
  } satisfies ComponentProps<typeof Notification>,
  BadgeDCL: {
    image: { uri: 'https://example.com/badge.png' },
    name: 'Traveler bronze',
    progress: 0.4,
  } satisfies ComponentProps<typeof BadgeDCL>,
  ChatMessage: {
    sender: { name: 'NamePlayer', type: 'claimed' },
    message: 'Meet me by the fountain.',
  } satisfies ComponentProps<typeof ChatMessage>,
  ChatHeader: {
    title: 'Nearby',
    actionLabel: 'Menu',
    onAction: noop,
  } satisfies ComponentProps<typeof ChatHeader>,
  ChatBox: {
    title: 'Nearby',
    children: null,
  } satisfies ComponentProps<typeof ChatBox>,
  MentionList: {
    items: [{ name: 'PlayerName', tag: '#edea' }],
    onSelect: noop,
  } satisfies ComponentProps<typeof MentionList>,
  CommandList: {
    items: ['/goto'],
    onSelect: noop,
  } satisfies ComponentProps<typeof CommandList>,
  SendButton: { label: 'Send', onPress: noop } satisfies ComponentProps<
    typeof SendButton
  >,
  EmoteName: {
    name: 'Dance of the fountain',
    rarity: 'legendary',
  } satisfies ComponentProps<typeof EmoteName>,
  LoaderBar: { progress: 0.5 } satisfies ComponentProps<typeof LoaderBar>,
  Accordion: {
    question: 'What are Credits?',
    answer: 'Credits are a digital in-app utility.',
    expanded: true,
    onToggle: noop,
  } satisfies ComponentProps<typeof Accordion>,
  CreditsPack: {
    amount: '260',
    price: '$24.99',
    image: 'large',
    onPress: noop,
  } satisfies ComponentProps<typeof CreditsPack>,
  InputChat: {
    value: '',
    onChangeText: noop,
    onSend: noop,
    placeholder: 'Write a message',
    sendLabel: 'Send',
  } satisfies ComponentProps<typeof InputChat>,
  PageDots: { count: 4, index: 1 } satisfies ComponentProps<typeof PageDots>,
  SnapCarousel: {
    data: ['a', 'b', 'c'],
    itemWidth: 294,
    gap: space.lg,
    keyOf: (item: string) => item,
    renderItem: () => null,
  } satisfies ComponentProps<typeof SnapCarousel<string>>,
  HudCircleButton: {
    icon: 'chat',
    label: 'Chat',
    badge: 3,
    onPress: noop,
  } satisfies ComponentProps<typeof HudCircleButton>,
  ActionSquareButton: {
    icon: 'share',
    label: 'Share',
    onPress: noop,
  } satisfies ComponentProps<typeof ActionSquareButton>,
};
