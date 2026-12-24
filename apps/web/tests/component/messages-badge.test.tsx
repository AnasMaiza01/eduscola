import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

const message = {
  id: '1', senderEmail: 'office@school.test', senderName: 'Office', recipientEmail: 'me@school.test', recipientName: 'Me',
  subject: 'Welcome', body: 'Hello', attachments: [], parentMessageId: null, isRead: false, starred: false, archived: false,
  createdAt: '2026-12-24T09:00:00.000Z',
};

const badge = () => document.querySelector('aside a[href="/dashboard/messages"]')?.textContent ?? '';

test('the sidebar count clears once the last message is opened, however slow the save is (feedback #748)', async () => {
  let read = false;
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Student' })),
    http.get(`${GATEWAY}/messages/unread-count`, () => HttpResponse.json({ count: read ? 0 : 1 })),
    http.get(`${GATEWAY}/messages/inbox`, () => HttpResponse.json({ messages: [{ ...message, isRead: read }] })),
    http.get(`${GATEWAY}/messages/1/thread`, () => HttpResponse.json({ messages: [message] })),
    // The write takes longer than a count, as it does for real.
    http.post(`${GATEWAY}/messages/1/read`, async () => { await delay(150); read = true; return HttpResponse.json({ id: '1', read: true }); }),
  );
  await openApp('/dashboard/messages', { role: 'Student' });
  await waitFor(() => expect(badge()).toContain('1'));
  await userEvent.click(await screen.findByText('Welcome'));
  await waitFor(() => expect(read).toBe(true));
  await waitFor(() => expect(badge()).not.toContain('1'), { timeout: 3000 });
});
