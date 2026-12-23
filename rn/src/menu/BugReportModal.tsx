import { useEffect, useRef, useState } from 'react';
import { BugReportDialog } from '@dcl/ui-native';
import { t } from '../i18n';
import { pickImage } from './pickImage';
import {
  addScreenshot,
  BugForm,
  CATEGORIES,
  emptyForm,
  removeScreenshot,
  withDescription,
} from './bugReport';

export type BugReportModalProps = {
  /** A world capture, attached on open. Without it (outside a world) the form opens empty. */
  capture?: () => Promise<string>;
  /** Opens the device gallery for "+"; resolves with a file URI, or `null` when cancelled. */
  pick?: () => Promise<string | null>;
  onSubmit: (form: BugForm) => Promise<void>;
  /** The report went through and the dialog now thanks the player; it stays until `onClose`. */
  onSent?: () => void;
  onClose: () => void;
  initial?: BugForm;
};

export const bugReportLabels = () => ({
  title: t('BUG_REPORT_TITLE'),
  issueType: t('BUG_REPORT_ISSUE_TYPE'),
  select: t('MENU_BUG_SELECT'),
  description: t('BUG_REPORT_DESCRIPTION'),
  descriptionPlaceholder: t('BUG_REPORT_DESCRIPTION_PLACEHOLDER'),
  screenshot: t('BUG_REPORT_SCREENSHOT'),
  addScreenshot: t('MENU_BUG_ADD_SCREENSHOT'),
  removeScreenshot: t('MENU_BUG_REMOVE_SCREENSHOT'),
  cancel: t('COMMON_CANCEL'),
  submit: t('COMMON_SUBMIT'),
  sentTitle: t('MENU_BUG_SENT_TITLE'),
  sentBody: t('MENU_BUG_SENT_BODY'),
  close: t('MENU_CLOSE'),
});

export const bugReportIssueTypes = () =>
  CATEGORIES.map(c => ({ value: c.value, label: t(c.label) }));

export function BugReportModal({
  capture,
  pick = pickImage,
  onSubmit,
  onSent,
  onClose,
  initial = emptyForm,
}: BugReportModalProps) {
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pickFailed, setPickFailed] = useState(false);
  const [sent, setSent] = useState(false);

  const picking = useRef(false);

  const choose = () => {
    if (picking.current) {
      return;
    }
    picking.current = true;
    setPickFailed(false);
    pick()
      .then(
        uri => uri && setForm(f => addScreenshot(f, uri)),
        () => setPickFailed(true),
      )
      .finally(() => {
        picking.current = false;
      });
  };

  useEffect(() => {
    if (initial.screenshots.length === 0) {
      capture?.()
        .then(uri => setForm(f => addScreenshot(f, uri)))
        .catch(() => undefined);
    }
    // Only the first open captures on its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = () => {
    setBusy(true);
    setFailed(false);
    onSubmit(form).then(
      () => {
        setBusy(false);
        setSent(true);
        onSent?.();
      },
      () => {
        setBusy(false);
        setFailed(true);
      },
    );
  };

  return (
    <BugReportDialog
      visible
      labels={bugReportLabels()}
      issueTypes={bugReportIssueTypes()}
      issueType={form.category}
      onIssueTypeChange={category => {
        setFailed(false);
        setForm(f => ({ ...f, category }));
      }}
      description={form.description}
      onDescriptionChange={text => {
        setFailed(false);
        setForm(f => withDescription(f, text));
      }}
      screenshots={form.screenshots.map(uri => ({ uri }))}
      onAddScreenshot={choose}
      onRemoveScreenshot={index => setForm(f => removeScreenshot(f, index))}
      submitting={busy}
      error={
        failed
          ? t('MENU_BUG_FAILED')
          : pickFailed
          ? t('MENU_BUG_PICK_FAILED')
          : undefined
      }
      sent={sent}
      onSubmit={submit}
      onRequestClose={onClose}
    />
  );
}
