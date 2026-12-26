import { waitFor } from '@testing-library/react';
import { expect, test } from 'vitest';
import { openApp } from './app';

/** The school's contact inbox is gone; its old link lands on the dashboard (feedback #783). */
test('no sidebar entry, and /dashboard/contact redirects', async () => {
  await openApp('/dashboard/contact', { role: 'Admin' });
  await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  await waitFor(() => expect(document.querySelector('a[href="/dashboard/feedback"]')).toBeTruthy());
  expect(document.querySelector('a[href="/dashboard/contact"]')).toBeNull();
});
