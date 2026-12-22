import { screen } from '@testing-library/react';

/** The control under a label: the app's labels are not associated with their fields (no htmlFor). */
export function field(label: string): HTMLInputElement {
  const node = screen.getAllByText((_, el) => el?.tagName === 'LABEL' && el.textContent!.trim().startsWith(label))[0];
  const input = node.closest('div:has(input, select, textarea)')!.querySelector('input, select, textarea');
  return input as HTMLInputElement;
}
