// The Profile screens are the only place where an untranslated key shows up as English UI: the
// edit form, the leave dialog and the toasts have no fallback of their own.
import { profile as en } from '../src/i18n/en/profile';
import { profile as es } from '../src/i18n/es/profile';
import { profile as ptBR } from '../src/i18n/pt_BR/profile';

const keys = Object.keys(en) as (keyof typeof en)[];

describe.each([
  ['es', es],
  ['pt_BR', ptBR],
] as const)('%s profile copy', (_locale, table) => {
  it('translates every English Profile key', () => {
    expect(keys.filter(key => !(key in table))).toEqual([]);
  });
});

describe('leave dialog', () => {
  it('reads in the device language', () => {
    expect(es.PROFILE_LEAVE_TITLE).not.toBe(en.PROFILE_LEAVE_TITLE);
    expect(ptBR.PROFILE_LEAVE_TITLE).not.toBe(en.PROFILE_LEAVE_TITLE);
    expect(es.PROFILE_LEAVE_BODY).not.toBe(en.PROFILE_LEAVE_BODY);
    expect(ptBR.PROFILE_LEAVE_BODY).not.toBe(en.PROFILE_LEAVE_BODY);
  });
});
