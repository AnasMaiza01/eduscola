import { Locator, expect } from '@playwright/test';

/**
 * The form control under a given label.
 *
 * The app's labels are NOT associated with their controls (no htmlFor/id), so
 * getByLabel() can't resolve them; and positional nth() selectors are brittle
 * (a date input answers to the "textbox" role, which silently shifts indices).
 * Match the label's text and take the next control that follows it in the DOM.
 *
 * `label` is matched as a prefix, so "Subject" finds "Subject (optional)".
 */
export function fieldByLabel(scope: Locator, label: string): Locator {
  const literal = label.includes('"') ? `concat("${label.split('"').join('", \'"\', "')}")` : `"${label}"`;
  return scope.locator(
    `xpath=.//label[starts-with(normalize-space(.), ${literal})]` +
      `/following::*[self::input or self::select or self::textarea][1]`,
  );
}

/**
 * Pick a <select> option by (a substring of) its visible text.
 *
 * Playwright's selectOption({ label }) needs the EXACT label, but several of
 * these selects render composite labels ("Sami Student · student@e2e.com",
 * "Algebra I — Group A · Algebra I"), so match on the option and select by its
 * value instead.
 */
/**
 * Dismiss a modal by clicking its backdrop.
 *
 * The app's Overlay closes on a click whose target IS the backdrop
 * (`e.target === e.currentTarget`); there is no Escape handler, so pressing
 * Escape leaves the overlay up and it silently swallows later clicks.
 */
export async function closeOverlay(overlay: Locator): Promise<void> {
  await overlay.click({ position: { x: 5, y: 5 } }); // the p-4 gutter = the backdrop itself
  await expect(overlay).toHaveCount(0);
}

export async function selectByText(select: Locator, text: string): Promise<void> {
  const option = select.locator('option', { hasText: text }).first();
  await expect(option, `a <select> option matching "${text}" exists`).toHaveCount(1);
  const value = await option.getAttribute('value');
  if (value === null) throw new Error(`option matching "${text}" has no value attribute`);
  await select.selectOption(value);
}
