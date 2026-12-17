import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppText,
  colors,
  Dialog,
  fonts,
  Icon,
  minTouchTarget,
  space,
  TextField,
  u,
} from '@dcl/ui-native';
import type { I18nKey } from '../i18n';
import { t } from '../i18n';
import { AddLinkDialog } from './AddLinkDialog';
import { EditFooter } from './EditFooter';
import { useFacePicture } from './facePicture';
import { FieldDropdown } from './FieldDropdown';
import { LinkChips } from './LinkChips';
import {
  buildPatch,
  draftFromProfile,
  isDirty,
  LIMITS,
  MAX_LINKS,
  resolveUsername,
} from './logic';
import {
  GENDERS,
  ORIENTATIONS,
  OptionId,
  PRONOUNS,
  RELATIONSHIPS,
} from './options';
import type {
  EditDraft,
  Profile,
  ProfileDeployPayload,
  ProfileLink,
  UsernameTab,
} from './types';
import { UsernameField, usernameError, usernameVariant } from './UsernameField';

type DropdownKey =
  | 'username'
  | 'pronouns'
  | 'gender'
  | 'sexualOrientation'
  | 'relationshipStatus';

export type EditProfileProps = {
  profile: Profile;
  /** Minted names of the account; empty until loaded or when it owns none. */
  names: readonly string[];
  onClose: () => void;
  onSave: (patch: ProfileDeployPayload) => void;
  /** Starting UI state, for previews. */
  initial?: {
    draft?: Partial<EditDraft>;
    tab?: UsernameTab;
    picked?: string;
    open?: DropdownKey;
    dialog?: 'leave' | 'link';
    link?: Partial<ProfileLink>;
    focus?: 'description' | 'linkTitle' | 'linkUrl';
    scrollY?: number;
  };
};

const optionList = (options: OptionId[]) =>
  options.map(o => ({ value: o.id, label: t(o.label) }));

const ADD_LINK_HEIGHT = u(34);
const TEXT_FIELDS = [
  ['employmentStatus', 'PROFILE_EMPLOYMENT_STATUS'],
  ['profession', 'PROFILE_PROFESSION'],
  ['realName', 'PROFILE_REAL_NAME'],
  ['hobbies', 'PROFILE_HOBBY'],
] as const satisfies readonly (readonly [keyof EditDraft, I18nKey])[];

function useKeyboardTop() {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', event =>
      setTop(event.endCoordinates.screenY),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setTop(null));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return top;
}
/** Edit Profile form: dirty tracking, leave guard, Add Link dialog and a patch of the changed fields on SAVE. */
export function EditProfile({
  profile,
  names,
  onClose,
  onSave,
  initial,
}: EditProfileProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboardTop = useKeyboardTop();
  const overlap = keyboardTop === null ? 0 : Math.max(0, height - keyboardTop);
  const offset = useRef(0);
  const scroller = useRef<ScrollView>(null);
  const [draft, setDraft] = useState<EditDraft>({
    ...draftFromProfile(profile),
    ...initial?.draft,
  });
  const [tab, setTab] = useState<UsernameTab>(
    initial?.tab ?? (profile.hasClaimedName ? 'unique' : 'nonUnique'),
  );
  const [picked, setPicked] = useState(
    initial?.picked ??
      (names.includes(profile.name) ? profile.name : names[0] ?? ''),
  );
  const [dialog, setDialog] = useState(initial?.dialog);
  // A face snapshot URL can be stale (guests regenerate theirs), so the fallback glyph has to come
  // back when the download fails instead of leaving an empty ring.
  const [faceFailed, setFaceFailed] = useState(false);
  // ADR-290 keeps snapshots out of the deployment, so the engine's render is the current one: a
  // `faceUrl` the profile still carries points at a snapshot from before it.
  const renderedFace = useFacePicture();
  const face = renderedFace ?? profile.faceUrl;
  // A new face must not keep the failure of the previous one.
  useEffect(() => setFaceFailed(false), [face]);
  const [open, setOpen] = useState<DropdownKey | undefined>(initial?.open);
  const [scrollY, setScrollY] = useState(initial?.scrollY ?? 0);
  const [viewport, setViewport] = useState(0);

  const revealInput = useCallback(
    (focused: boolean) => {
      if (!focused || keyboardTop === null || dialog) return;
      requestAnimationFrame(() => {
        const input = TextInput.State.currentlyFocusedInput();
        // The editor header is outside the scroll view. Compare in window coordinates.
        input?.measureInWindow((_x, y, _width, h) => {
          if (input !== TextInput.State.currentlyFocusedInput()) return;
          const delta = y + h + space.xl - keyboardTop;
          if (delta > 0)
            scroller.current?.scrollTo({ y: offset.current + delta });
        });
      });
    },
    [keyboardTop, dialog],
  );
  useEffect(() => {
    revealInput(keyboardTop !== null);
  }, [keyboardTop, revealInput]);

  const set = <K extends keyof EditDraft>(key: K, value: EditDraft[K]) =>
    setDraft(current => ({ ...current, [key]: value }));
  const variant = usernameVariant(names, profile.hasClaimedName);
  const patch = buildPatch(
    profile,
    draft,
    resolveUsername(tab, draft.name, names, picked),
  );
  const typing = variant !== 'tabs' || tab === 'nonUnique';
  const canSave =
    isDirty(patch) && !(typing && !profile.guest && usernameError(draft.name));
  const dirty = isDirty(patch);

  const leave = () => (dirty ? setDialog('leave') : onClose());
  const guard = useRef(leave);
  guard.current = leave;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      guard.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  const dropdown = (
    key: Exclude<DropdownKey, 'username'>,
    label: I18nKey,
    options: { value: string; label: string }[],
  ) => (
    <FieldDropdown
      label={t(label)}
      value={draft[key] || null}
      options={options}
      onChange={value => set(key, value)}
      scrollY={scrollY}
      visibleBottom={viewport}
      open={open === key}
      onOpenChange={isOpen => setOpen(isOpen ? key : undefined)}
    />
  );

  return (
    <View
      style={[
        styles.root,
        { paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      <View
        style={[
          styles.header,
          { paddingTop: Math.max(insets.top + u(10), u(41)) },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('PROFILE_BACK')}
          hitSlop={12}
          onPress={leave}
        >
          <Icon name="chevronLeft" size={26} />
        </Pressable>
        <AppText variant="heading" style={styles.title}>
          {t('PROFILE_EDIT_PROFILE')}
        </AppText>
      </View>
      <ScrollView
        ref={scroller}
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          overlap > 0 && { paddingBottom: overlap + space.xl },
        ]}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={e => {
          offset.current = e.nativeEvent.contentOffset.y;
          setScrollY(offset.current);
        }}
        onLayout={e => {
          setViewport(e.nativeEvent.layout.height);
          if (initial?.scrollY) {
            scroller.current?.scrollTo({ y: initial.scrollY, animated: false });
          }
        }}
      >
        <View style={styles.avatar}>
          {face && !faceFailed ? (
            <Image
              source={{ uri: face }}
              style={styles.face}
              onError={() => setFaceFailed(true)}
            />
          ) : (
            <Icon name="user" size={48} color={colors.purple350} />
          )}
        </View>
        <View style={open === 'username' ? styles.raised : undefined}>
          <UsernameField
            variant={variant}
            value={draft.name}
            onChange={name => set('name', name)}
            onFocusChange={revealInput}
            tag={profile.tag}
            names={names}
            tab={tab}
            onTab={setTab}
            picked={picked}
            onPick={setPicked}
            disabled={profile.guest}
            defaultOpen={open === 'username'}
            onOpenChange={isOpen => setOpen(isOpen ? 'username' : undefined)}
          />
        </View>
        <TextField
          label={t('PROFILE_DESCRIPTION')}
          helper={t('PROFILE_DESCRIBE_YOURSELF_IN_A_FEW_WORDS')}
          helperAbove
          autoFocus={initial?.focus === 'description'}
          value={draft.description}
          onChangeText={text => set('description', text)}
          placeholder={t('PROFILE_TEXT_HINT')}
          onFocusChange={revealInput}
          onClear={() => set('description', '')}
          multiline
          multilineHeight={108}
          maxLength={LIMITS.description}
          showCounter
          counterBelow
        />
        <View>
          <AppText variant="H5">{t('PROFILE_LINKS')}</AppText>
          <AppText variant="caption" style={styles.helper}>
            {t('PROFILE_ADD_UP_TO_5_LINKS_TO')}
          </AppText>
          <LinkChips
            links={draft.links}
            onRemove={index =>
              set(
                'links',
                draft.links.filter((_, i) => i !== index),
              )
            }
          />
          {draft.links.length < MAX_LINKS && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('PROFILE_ADD_LINK_CAPS')}
              onPress={() => setDialog('link')}
              hitSlop={{
                top: Math.max(0, (minTouchTarget - ADD_LINK_HEIGHT) / 2),
                bottom: Math.max(0, (minTouchTarget - ADD_LINK_HEIGHT) / 2),
              }}
              style={[styles.add, draft.links.length > 0 && styles.addGap]}
            >
              <Icon name="plus" size={10} strokeWidth={2} />
              <AppText variant="button" style={styles.addLabel}>
                {t('PROFILE_ADD_LINK_CAPS')}
              </AppText>
            </Pressable>
          )}
        </View>
        <TextField
          label={t('PROFILE_COUNTRY')}
          value={draft.country}
          placeholder={t('PROFILE_TEXT_HINT')}
          onChangeText={value => set('country', value)}
          onFocusChange={revealInput}
          onClear={() => set('country', '')}
          maxLength={LIMITS.field}
        />
        {dropdown('pronouns', 'PROFILE_PRONOUNS', optionList(PRONOUNS))}
        {dropdown('gender', 'PROFILE_GENDER', optionList(GENDERS))}
        {dropdown(
          'sexualOrientation',
          'PROFILE_SEXUAL_ORIENTATION',
          optionList(ORIENTATIONS),
        )}
        {dropdown(
          'relationshipStatus',
          'PROFILE_RELATIONSHIP',
          optionList(RELATIONSHIPS),
        )}
        {TEXT_FIELDS.map(([key, label]) => (
          <TextField
            key={key}
            label={t(label)}
            placeholder={t('PROFILE_TEXT_HINT')}
            onFocusChange={revealInput}
            value={draft[key]}
            onChangeText={text => set(key, text)}
            onClear={() => set(key, '')}
            maxLength={LIMITS.field}
          />
        ))}
      </ScrollView>
      {keyboardTop === null && (
        <EditFooter
          canSave={canSave}
          bottomInset={insets.bottom}
          onCancel={leave}
          onSave={() => onSave(patch)}
        />
      )}
      <Dialog
        visible={dialog === 'leave'}
        icon="alert"
        scrimColor={colors.black40}
        portraitBottomInset={u(62)}
        title={t('PROFILE_LEAVE_TITLE')}
        body={t('PROFILE_LEAVE_BODY')}
        onRequestClose={() => setDialog(undefined)}
        buttons={[
          { label: t('PROFILE_LEAVE'), tone: 'dark', onPress: onClose },
          { label: t('PROFILE_STAY'), onPress: () => setDialog(undefined) },
        ]}
      />
      <AddLinkDialog
        visible={dialog === 'link'}
        initial={initial?.link}
        focus={
          initial?.focus === 'linkTitle'
            ? 'title'
            : initial?.focus === 'linkUrl'
            ? 'url'
            : undefined
        }
        onCancel={() => setDialog(undefined)}
        onSave={link => {
          set('links', [...draft.links, link]);
          setDialog(undefined);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  raised: { zIndex: 50 },
  root: { ...StyleSheet.absoluteFill, backgroundColor: colors.brand },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(12),
    paddingHorizontal: u(24),
    paddingBottom: u(8),
  },
  title: { fontSize: u(24) },
  content: {
    paddingHorizontal: u(24),
    paddingTop: u(25),
    paddingBottom: u(16),
    gap: u(30),
  },
  avatar: {
    alignSelf: 'center',
    width: u(88),
    height: u(88),
    borderRadius: u(44),
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: colors.lavenderLight,
  },
  face: { width: u(88), height: u(88) },
  helper: { fontSize: u(10), color: colors.pearl, marginVertical: u(5) },
  add: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(6),
    height: ADD_LINK_HEIGHT,
    paddingHorizontal: u(12),
    marginTop: u(5),
    borderRadius: u(8),
    backgroundColor: colors.black40,
  },
  addGap: { marginTop: u(12) },
  addLabel: { fontFamily: fonts.bold, fontSize: u(11) },
});
