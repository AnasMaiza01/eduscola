import { z } from 'zod';
import { UI_REF } from '@eduscola/contracts';
import { readTool, L, AssistantTool } from './types';

/**
 * Tools that act on the user's own screen, the way the user would: read what
 * it shows, click a control, type into fields. They hold no data access of
 * their own — whatever a click triggers goes through the same route, with the
 * same permissions, as the user's own click — and the browser asks the user in
 * the conversation before any click or request that would change data.
 */
const ref = () => z.string().regex(UI_REF, 'must be a ref from the latest screen, such as e12');
/** A typed value: one line, or a few for a text area. */
const typed = () => z.string().max(2000).regex(/^[^\u0000-\u0008\u000b-\u001f\u007f]*$/, 'must be plain text');

export const SCREEN_READ_TOOL: AssistantTool = readTool({
  name: 'ui_read',
  title: L('Read the screen', 'Lire l’écran'),
  description: 'Read what the user\'s screen shows right now: its text and the controls you can use, each with a ref (e12). Call it before acting on the page ("fill this form", "click Add", "open the second tab") and whenever you need the current state. When a dialog is open only the dialog is shown.',
  input: {},
  feature: null,
  screen: () => ({ kind: 'read' }),
  run: async () => null,
});

export const SCREEN_CLICK_TOOL: AssistantTool = readTool({
  name: 'ui_click',
  title: L('Click on the screen', 'Cliquer à l’écran'),
  description: 'Click one control of the latest screen (button, link, tab, option, checkbox) by its ref. Controls marked "asks approval" are clicked only after the user approves in the panel, and any click that would change data asks too. Returns what happened and the screen as it is now.',
  input: { ref: ref().describe('The control to click, from the latest screen') },
  feature: null,
  screen: (args) => ({ kind: 'click', ref: args.ref }),
  run: async () => null,
});

export const SCREEN_FILL_TOOL: AssistantTool = readTool({
  name: 'ui_fill',
  title: L('Fill in fields', 'Remplir des champs'),
  description: 'Type into text fields and choose options in the latest screen, several fields at once. Text fields: the value replaces what is there (dates as YYYY-MM-DD). Select lists: the visible label of the option. Checkboxes: "true" or "false". Filling saves nothing by itself. Returns what happened and the screen as it is now.',
  input: {
    fields: z.array(z.object({ ref: ref(), value: typed() })).min(1).max(30).describe('The fields to fill, in order'),
  },
  feature: null,
  screen: (args) => ({ kind: 'fill', fields: args.fields as Array<{ ref: string; value: string }> }),
  run: async () => null,
});

export const SCREEN_TOOLS: readonly AssistantTool[] = [SCREEN_READ_TOOL, SCREEN_CLICK_TOOL, SCREEN_FILL_TOOL];
