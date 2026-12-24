import type { I18nKey } from '../i18n';

export type ChatCommandInfo = {
  /** As typed. */
  name: string;
  /** Absent for `/help`, which is suggested but not listed by itself. */
  description?: I18nKey;
  example?: I18nKey;
};

/** The commands players are shown: suggested while typing `/` and listed by `/help`. The engine runs
 * them all (`chat_commands.rs`) plus a few it keeps unlisted (`/pos`, `/clear`, `/changerealm`). */
export const CHAT_COMMANDS: ChatCommandInfo[] = [
  {
    name: '/goto',
    description: 'CHAT_COMMAND_GOTO',
    example: 'CHAT_COMMAND_GOTO_EXAMPLE',
  },
  {
    name: '/world',
    description: 'CHAT_COMMAND_WORLD',
    example: 'CHAT_COMMAND_WORLD_EXAMPLE',
  },
  { name: '/reload', description: 'CHAT_COMMAND_RELOAD' },
  { name: '/help' },
];

const firstWordEnd = (text: string): number => {
  const space = text.search(/\s/);
  return space === -1 ? text.length : space;
};

/** The command typed so far, while the input starts with `/` and the caret is still in that first
 * word; null otherwise. */
export function commandQuery(text: string, caret: number): string | null {
  if (!text.startsWith('/')) {
    return null;
  }
  const end = firstWordEnd(text);
  return caret <= end ? text.slice(0, end).toLowerCase() : null;
}

/** The commands that complete what was typed; a command typed in full needs no suggestion. */
export function matchCommands(query: string): string[] {
  return CHAT_COMMANDS.map(c => c.name).filter(
    name => name.startsWith(query) && name !== query,
  );
}

/** Replaces the typed command with `name` and a space, keeping any arguments after it. */
export function applyCommand(
  text: string,
  name: string,
): { text: string; caret: number } {
  const rest = text.slice(firstWordEnd(text)).trimStart();
  return { text: `${name} ${rest}`, caret: name.length + 1 };
}

/** `/help` is answered by the chat itself, never sent to the engine. */
export function isHelpCommand(message: string): boolean {
  return message.slice(0, firstWordEnd(message)).toLowerCase() === '/help';
}
