import { ACADEMIC_TOOLS } from './academics';
import { NAVIGATION_TOOLS } from './navigation';
import { OPERATION_TOOLS } from './operations';
import { SCREEN_TOOLS } from './screen';
import { STUDENT_TOOLS } from './students';
import { SUPPORT_TOOLS } from './support';
import { AssistantTool } from './types';

/**
 * Every tool the assistant has. A tool is a thin, validated wrapper over a route
 * the interface already uses: it holds no business rule, no SQL and no identity
 * of its own. Adding one = adding an entry here.
 */
export const ASSISTANT_TOOLS: readonly AssistantTool[] = [...STUDENT_TOOLS, ...ACADEMIC_TOOLS, ...OPERATION_TOOLS, ...NAVIGATION_TOOLS, ...SUPPORT_TOOLS, ...SCREEN_TOOLS];

const BY_NAME = new Map(ASSISTANT_TOOLS.map((t) => [t.name, t]));
if (BY_NAME.size !== ASSISTANT_TOOLS.length) throw new Error('assistant tool names must be unique');

export function toolByName(name: string): AssistantTool | undefined {
  return BY_NAME.get(name);
}

export * from './types';
