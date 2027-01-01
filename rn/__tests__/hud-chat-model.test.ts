import { parseBbcode } from '../src/hud/bbcode';
import {
  escapeUrlForLink,
  isSafeUrl,
  nameColor,
  rowKind,
  systemLine,
  tokenize,
  truncateReduced,
} from '../src/hud/chatModel';
import {
  applyCommand,
  commandQuery,
  isHelpCommand,
  matchCommands,
} from '../src/hud/commands';
import { applyMention } from '../src/hud/mentions';

describe('parseBbcode', () => {
  it('turns color and bold tags into styled runs', () => {
    expect(
      parseBbcode('[color=#ccc]🟢 Teleported to [b]0,0[/b][/color]'),
    ).toEqual([
      { text: '🟢 Teleported to ', color: '#ccc' },
      { text: '0,0', color: '#ccc', bold: true },
    ]);
  });

  it('keeps plain text and drops unknown or unbalanced tags', () => {
    expect(parseBbcode('hello [i]x[/i] [b]y')).toEqual([
      { text: 'hello x ' },
      { text: 'y', bold: true },
    ]);
  });
});

describe('systemLine', () => {
  it('reads the kind the engine wraps the line in', () => {
    expect(systemLine('[error]Unknown command. Type /help[/error]')).toEqual({
      kind: 'error',
      message: 'Unknown command. Type /help',
    });
    expect(systemLine('[success]You have been teleported.[/success]')).toEqual({
      kind: 'success',
      message: 'You have been teleported.',
    });
  });

  it('treats an untagged line as info and drops its BBCode', () => {
    expect(
      systemLine('[color=#cfc][b]Position (DCL)[/b][/color]\nRealm: main'),
    ).toEqual({ kind: 'info', message: 'Position (DCL)\nRealm: main' });
    expect(systemLine('[error]unbalanced[/info]').kind).toBe('info');
  });
});

describe('commands', () => {
  it('queries only while the caret is in a first word that starts with /', () => {
    expect(commandQuery('/', 1)).toBe('/');
    expect(commandQuery('/GO', 3)).toBe('/go');
    expect(commandQuery('/goto 0,0', 9)).toBeNull();
    expect(commandQuery('/goto 0,0', 2)).toBe('/goto');
    expect(commandQuery('hi /go', 6)).toBeNull();
  });

  it('matches command names by prefix', () => {
    expect(matchCommands('/')).toEqual(['/goto', '/world', '/reload', '/help']);
    expect(matchCommands('/r')).toEqual(['/reload']);
    expect(matchCommands('/x')).toEqual([]);
    expect(matchCommands('/help')).toEqual([]);
  });

  it('fills the picked command and keeps the arguments', () => {
    expect(applyCommand('/wo', '/world')).toEqual({
      text: '/world ',
      caret: 7,
    });
    expect(applyCommand('/g 0,0', '/goto')).toEqual({
      text: '/goto 0,0',
      caret: 6,
    });
  });

  it('recognises /help in any case, alone or with words after it', () => {
    expect(isHelpCommand('/help')).toBe(true);
    expect(isHelpCommand('/HELP me')).toBe(true);
    expect(isHelpCommand('/helpme')).toBe(false);
    expect(isHelpCommand('help')).toBe(false);
  });
});

describe('nameColor', () => {
  it('is deterministic and a hex colour', () => {
    expect(nameColor('Clara#1f0a')).toBe(nameColor('Clara#1f0a'));
    expect(nameColor('x')).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('truncateReduced', () => {
  it('cuts at 80 chars with an ellipsis', () => {
    const text = 'a'.repeat(100);
    expect(truncateReduced(text)).toBe(`${'a'.repeat(80)}...`);
    expect(truncateReduced('short')).toBe('short');
  });
});

describe('isSafeUrl', () => {
  it('accepts plain https and rejects dangerous ones', () => {
    expect(isSafeUrl('https://decentraland.org/play')).toBe(true);
    expect(isSafeUrl('http://decentraland.org')).toBe(false);
    expect(isSafeUrl('https://x.org/javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('https://x.org/<b>')).toBe(false);
    expect(isSafeUrl('https://x.org//evil')).toBe(false);
    expect(isSafeUrl(`https://x.org/${'a'.repeat(2100)}`)).toBe(false);
  });
  it('escapes brackets for the link target', () => {
    expect(escapeUrlForLink('https://x.org/[a]')).toBe('https://x.org/%5Ba%5D');
  });
});

describe('tokenize', () => {
  const ctx = { names: ['Clara#1f0a', 'Bob'], myName: 'Bob' };

  it('finds urls, bare domains and trims trailing punctuation', () => {
    const out = tokenize(
      'see https://decentraland.org/play, or amazon.com.',
      ctx,
    );
    expect(
      out.filter(s => s.kind === 'url').map(s => [s.text, s.value]),
    ).toEqual([
      ['https://decentraland.org/play', 'https://decentraland.org/play'],
      ['amazon.com', 'https://amazon.com'],
    ]);
    expect(out.map(s => s.text).join('')).toBe(
      'see https://decentraland.org/play, or amazon.com.',
    );
  });

  it('finds coordinates inside the world only', () => {
    const out = tokenize('meet at -12,45 or 999,1', ctx);
    expect(out.filter(s => s.kind === 'coord').map(s => s.value)).toEqual([
      '-12,45',
    ]);
  });

  it('finds world names before urls', () => {
    const out = tokenize('go to spacerunner.dcl.eth now', ctx);
    expect(out.find(s => s.kind === 'world')?.value).toBe(
      'spacerunner.dcl.eth',
    );
    expect(out.some(s => s.kind === 'url')).toBe(false);
  });

  it('marks known mentions clickable and mentions of me', () => {
    const out = tokenize('hi @Clara#1f0a and @Bob and @ghost', ctx);
    const mentions = out.filter(s => s.kind === 'mention');
    expect(mentions.map(s => [s.text, s.value, s.mine ?? false])).toEqual([
      ['@Clara#1f0a', 'Clara#1f0a', false],
      ['@Bob', 'Bob', true],
    ]);
  });

  it('matches names followed by punctuation, with spaces, or in the wrong case', () => {
    const named = {
      names: ['Kenz0', 'Lara Fire', 'Lara', 'Bob#a1b2', 'Anaïs'],
      myName: 'Me',
    };
    const found = (text: string) =>
      tokenize(text, named)
        .filter(s => s.kind === 'mention')
        .map(s => [s.text, s.value]);
    expect(found('hey @Kenz0!')).toEqual([['@Kenz0', 'Kenz0']]);
    expect(found('@kenz0 hi')).toEqual([['@Kenz0', 'Kenz0']]);
    expect(found('@Lara Fire, come')).toEqual([['@Lara Fire', 'Lara Fire']]);
    expect(found('@Lara come')).toEqual([['@Lara', 'Lara']]);
    expect(found('@Bob hi')).toEqual([['@Bob#a1b2', 'Bob#a1b2']]);
    expect(found('@Anaïs!')).toEqual([['@Anaïs', 'Anaïs']]);
    expect(found('@Kenz0x and mail@Kenz0')).toEqual([]);
  });

  it('needs the tag when two nearby profiles share a name', () => {
    const twins = { names: ['Bob#a1b2', 'Bob#c3d4'] };
    const found = (text: string) =>
      tokenize(text, twins)
        .filter(s => s.kind === 'mention')
        .map(s => s.value);
    expect(found('@Bob hi')).toEqual([]);
    expect(found('@Bob#c3d4 hi')).toEqual(['Bob#c3d4']);
  });

  describe('a message that mentions @KaelStarfall#0dc1', () => {
    const text = 'hi @KaelStarfall#0dc1';
    const mentionsOf = (c: { names: string[]; myName?: string }) =>
      tokenize(text, c)
        .filter(s => s.kind === 'mention')
        .map(s => [s.text, s.mine ?? false]);

    it('resolves against the nearby profiles, in any case', () => {
      expect(mentionsOf({ names: ['KaelStarfall#0dc1'] })).toEqual([
        ['@KaelStarfall#0dc1', false],
      ]);
      expect(
        tokenize('hi @kaelstarfall#0DC1', { names: ['KaelStarfall#0dc1'] })[1],
      ).toMatchObject({ kind: 'mention', text: '@KaelStarfall#0dc1' });
    });

    it('is mine when KaelStarfall is the own profile, loaded or not nearby', () => {
      expect(mentionsOf({ names: [], myName: 'KaelStarfall#0dc1' })).toEqual([
        ['@KaelStarfall#0dc1', true],
      ]);
    });

    it('is still a mention when the profile is not nearby and the own one is not loaded', () => {
      expect(mentionsOf({ names: [] })).toEqual([
        ['@KaelStarfall#0dc1', false],
      ]);
      expect(mentionsOf({ names: ['Otam#edea'] })).toEqual([
        ['@KaelStarfall#0dc1', false],
      ]);
    });

    it('is mine when the typed tag is the own one even if only the own profile is known', () => {
      expect(
        mentionsOf({ names: ['Otam#edea'], myName: 'KaelStarfall#0dc1' }),
      ).toEqual([['@KaelStarfall#0dc1', true]]);
    });

    it('does not turn an email or a bare name into a mention', () => {
      expect(
        tokenize('mail kael@KaelStarfall#0dc1 or @ghost', { names: [] }).some(
          s => s.kind === 'mention',
        ),
      ).toBe(false);
    });

    it('keeps the name a claimed profile is picked with from the suggestions', () => {
      expect(
        tokenize(applyMention('hi @Kae', 7, 'Kael').text, { names: ['Kael'] })
          .filter(s => s.kind === 'mention')
          .map(s => s.text),
      ).toEqual(['@Kael']);
    });
  });

  describe('the desktop form of a name with spaces (letters and digits only, same tag)', () => {
    const mentionsOf = (
      text: string,
      c: { names: string[]; myName?: string },
    ) =>
      tokenize(text, c)
        .filter(s => s.kind === 'mention')
        .map(s => [s.text, s.mine ?? false]);

    it('is mine when the own profile has a space', () => {
      expect(
        mentionsOf('Otam: hi @KaelStarfall#0dc1', {
          names: [],
          myName: 'Kael Starfall#0dc1',
        }),
      ).toEqual([['@Kael Starfall#0dc1', true]]);
      expect(
        mentionsOf('@KaiNightsky#5e2f', {
          names: [],
          myName: 'Kai Nightsky#5e2f',
        }),
      ).toEqual([['@Kai Nightsky#5e2f', true]]);
    });

    it('styles but does not claim a nearby profile with a space', () => {
      expect(
        mentionsOf('hey @KaiNightsky#5e2f', {
          names: ['Kai Nightsky#5e2f'],
          myName: 'Otam#edea',
        }),
      ).toEqual([['@Kai Nightsky#5e2f', false]]);
    });

    it('matches the bare name, any case, and the name typed with its space', () => {
      const c = { names: [], myName: 'Kai Nightsky#5e2f' };
      expect(mentionsOf('@kainightsky hi', c)).toEqual([
        ['@Kai Nightsky#5e2f', true],
      ]);
      expect(mentionsOf('@KAI NIGHTSKY#5E2F!', c)).toEqual([
        ['@Kai Nightsky#5e2f', true],
      ]);
      expect(mentionsOf('@Kai Nightsky hi', c)).toEqual([
        ['@Kai Nightsky#5e2f', true],
      ]);
    });

    it('stays a styled part when no profile is loaded', () => {
      expect(mentionsOf('@KaiNightsky#5e2f', { names: [] })).toEqual([
        ['@KaiNightsky#5e2f', false],
      ]);
    });

    it('does not match emails, glued words or a longer name', () => {
      const c = { names: ['Kai Nightsky#5e2f'], myName: 'Lara Fire#1111' };
      expect(mentionsOf('a@KaiNightsky#5e2f', c)).toEqual([]);
      expect(mentionsOf('mail me@b.com and a@b', c)).toEqual([]);
      expect(mentionsOf('@KaiNightskyx#5e2f', c)).toEqual([
        ['@KaiNightskyx#5e2f', false],
      ]);
    });

    it('tells apart names that differ by a space or a tag', () => {
      const c = {
        names: ['Kai Night#aaaa', 'KaiNight#bbbb'],
        myName: 'Kai Night#cccc',
      };
      expect(mentionsOf('@KaiNight#aaaa', c)).toEqual([
        ['@Kai Night#aaaa', false],
      ]);
      expect(mentionsOf('@KaiNight#bbbb', c)).toEqual([
        ['@KaiNight#bbbb', false],
      ]);
      expect(mentionsOf('@KaiNight#cccc', c)).toEqual([
        ['@Kai Night#cccc', true],
      ]);
      expect(mentionsOf('@KaiNight', c)).toEqual([]);
    });

    it('round-trips what the suggestions insert', () => {
      const inserted = applyMention('hi @Kai', 7, 'Kai Nightsky#5e2f').text;
      expect(inserted).toBe('hi @KaiNightsky#5e2f ');
      expect(
        mentionsOf(inserted, { names: [], myName: 'Kai Nightsky#5e2f' }),
      ).toEqual([['@Kai Nightsky#5e2f', true]]);
    });
  });

  it('does not link unsafe urls', () => {
    const out = tokenize('x www.bad.com/<script>', ctx);
    expect(out.every(s => s.kind === 'text')).toBe(true);
  });

  it('returns one text segment for plain messages', () => {
    expect(tokenize('hello world', ctx)).toEqual([
      { kind: 'text', text: 'hello world' },
    ]);
  });
});

describe('rowKind', () => {
  const base = { id: '1', message: 'x', timestamp: 0 };
  it('classifies system, own and other lines', () => {
    expect(rowKind({ ...base, address: 'system' }, undefined)).toBe('system');
    expect(rowKind({ ...base, address: '0xa' }, { own: true } as never)).toBe(
      'own',
    );
    expect(rowKind({ ...base, address: '0xb' }, undefined)).toBe('other');
  });
});
