import {
  ImageSourcePropType,
  Keyboard,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Alert } from './Alert';
import { AppText } from './AppText';
import { Dialog } from './Dialog';
import { Dropdown, DropdownOption } from './Dropdown';
import { ScreenshotCard } from './ScreenshotCard';
import { TextField } from './TextField';
import { color, space } from './tokens';

export const BUG_DESCRIPTION_MAX = 300;
/** The world capture plus two more; the row scrolls sideways past two tiles. */
export const BUG_SCREENSHOTS_MAX = 3;

/** Bug report form: the Bug dialog with an issue type, a description (300 characters) and up to
 * three screenshots: the attached ones, then one + tile while there is room. Submit stays disabled until both required fields are filled; while
 * `submitting` it spins and the dialog cannot be closed. Once `sent`, the same dialog shows the
 * success message (one modal, so nothing is presented while another closes). The caller passes
 * every translated string.
 * Figma Modal/BugReport: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1437-214
 */
export function BugReportDialog({
  visible,
  labels,
  issueTypes,
  issueType,
  onIssueTypeChange,
  issueTypeOpen = false,
  description,
  onDescriptionChange,
  screenshots,
  onAddScreenshot,
  onRemoveScreenshot,
  submitting = false,
  error,
  sent = false,
  onSubmit,
  onRequestClose,
}: {
  visible: boolean;
  labels: {
    title: string;
    issueType: string;
    select: string;
    description: string;
    descriptionPlaceholder: string;
    screenshot: string;
    addScreenshot: string;
    removeScreenshot: string;
    cancel: string;
    submit: string;
    sentTitle: string;
    sentBody: string;
    close: string;
  };
  issueTypes: DropdownOption[];
  issueType: string | null;
  onIssueTypeChange: (value: string) => void;
  /** The issue type list starts open (gallery). */
  issueTypeOpen?: boolean;
  description: string;
  onDescriptionChange: (text: string) => void;
  screenshots: ImageSourcePropType[];
  /** The "+" tile, shown once while fewer than `BUG_SCREENSHOTS_MAX` are attached. */
  onAddScreenshot: () => void;
  onRemoveScreenshot: (index: number) => void;
  submitting?: boolean;
  /** Why the last submit failed, shown above the buttons. */
  error?: string;
  sent?: boolean;
  onSubmit: () => void;
  onRequestClose: () => void;
}) {
  const ready = issueType !== null && description.trim().length > 0;
  const canAdd = screenshots.length < BUG_SCREENSHOTS_MAX;
  const close = submitting ? () => {} : onRequestClose;
  return (
    <Dialog
      visible={visible}
      icon={sent ? 'success' : 'bug'}
      title={sent ? labels.sentTitle : labels.title}
      body={sent ? labels.sentBody : undefined}
      onRequestClose={close}
      form={!sent}
      buttons={
        sent
          ? [{ label: labels.close, onPress: onRequestClose }]
          : [
              {
                label: labels.cancel,
                tone: 'secondary',
                onPress: close,
                disabled: submitting,
              },
              {
                label: labels.submit,
                onPress: onSubmit,
                disabled: !ready,
                loading: submitting,
              },
            ]
      }
    >
      {sent ? undefined : (
        <View style={styles.fields}>
          <Dropdown
            label={labels.issueType}
            required
            placeholder={labels.select}
            value={issueType}
            options={issueTypes}
            onChange={onIssueTypeChange}
            maxVisibleRows={issueTypes.length}
            defaultOpen={issueTypeOpen}
            // The whole list only fits in the card once the keyboard is down.
            onOpenChange={open => open && Keyboard.dismiss()}
          />
          <TextField
            label={labels.description}
            required
            placeholder={labels.descriptionPlaceholder}
            value={description}
            onChangeText={onDescriptionChange}
            multiline
            maxLength={BUG_DESCRIPTION_MAX}
            showCounter
            counterBelow="start"
          />
          <View style={styles.shots}>
            <AppText variant="H5" style={styles.label}>
              {labels.screenshot}
            </AppText>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.row}
              contentContainerStyle={styles.rowContent}
            >
              {screenshots.map((image, index) => (
                <ScreenshotCard
                  key={index}
                  image={image}
                  accessibilityLabel={labels.screenshot}
                  onRemove={() => onRemoveScreenshot(index)}
                  removeLabel={labels.removeScreenshot}
                />
              ))}
              {canAdd && (
                <ScreenshotCard
                  accessibilityLabel={labels.addScreenshot}
                  onPress={onAddScreenshot}
                />
              )}
            </ScrollView>
          </View>
          {!!error && <Alert background="translucent" message={error} />}
        </View>
      )}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.xl, alignSelf: 'stretch' },
  shots: { gap: space['10'] },
  label: { color: color.text.primary },
  // The scroll view clips, so the remove buttons that stick out of the tiles get room inside it.
  row: { flexGrow: 0, marginTop: -space['10'] },
  rowContent: {
    gap: space.xl,
    paddingTop: space['10'],
    paddingRight: space.xs,
  },
});
