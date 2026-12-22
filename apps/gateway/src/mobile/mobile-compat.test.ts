import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { test } from 'vitest';
import {
  headerOne,
  mobileCodeStamp,
  mobileCompatPathOpen,
  mobileLockEnabled,
  mobileUpdateRequired,
  readMobileStoreLinks,
} from './mobile-compat';

test('the lock follows NODE_ENV unless MOBILE_APP_LOCK overrides it', () => {
  assert.equal(mobileLockEnabled({ NODE_ENV: 'production' }), true);
  assert.equal(mobileLockEnabled({ NODE_ENV: 'development' }), false);
  assert.equal(mobileLockEnabled({}), false);
  assert.equal(mobileLockEnabled({ NODE_ENV: 'production', MOBILE_APP_LOCK: '0' }), false);
  assert.equal(mobileLockEnabled({ NODE_ENV: 'development', MOBILE_APP_LOCK: '1' }), true);
  assert.equal(mobileLockEnabled({ MOBILE_APP_LOCK: 'off' }), false);
});

test('only a mobile client whose stamp does not match is blocked', () => {
  const stamp = 'abc';
  assert.equal(mobileUpdateRequired({ enforce: false, stamp, userAgent: 'EduScolaMobile/1.0', compatHeader: 'old' }), false);
  assert.equal(mobileUpdateRequired({ enforce: true, stamp, userAgent: 'Mozilla/5.0' }), false, 'the web app is not blocked');
  assert.equal(mobileUpdateRequired({ enforce: true, stamp, userAgent: 'EduScolaMobile/1.0', compatHeader: stamp }), false);
  assert.equal(mobileUpdateRequired({ enforce: true, stamp, userAgent: 'EduScolaMobile/1.0', compatHeader: 'old' }), true);
  assert.equal(mobileUpdateRequired({ enforce: true, stamp, userAgent: 'EduScolaMobile/1.0' }), true, 'a binary from before this check');
  assert.equal(mobileUpdateRequired({ enforce: true, stamp, compatHeader: 'old' }), true, 'the header alone marks the phone');
});

test('health and the compatibility route stay reachable', () => {
  assert.equal(mobileCompatPathOpen('/mobile/compatibility'), true);
  assert.equal(mobileCompatPathOpen('/mobile/compatibility/'), true);
  assert.equal(mobileCompatPathOpen('/api/mobile/compatibility'), true);
  assert.equal(mobileCompatPathOpen('/health'), true);
  assert.equal(mobileCompatPathOpen('/students'), false);
  assert.equal(mobileCompatPathOpen('/auth/login'), false);
});

test('a header array uses the first value', () => {
  assert.equal(headerOne(['EduScolaMobile/1.0', 'other']), 'EduScolaMobile/1.0');
  assert.equal(headerOne(undefined), '');
});

test('the stamp changes when product source changes and ignores tests', () => {
  const root = mkdtempSync(join(tmpdir(), 'mobile-compat-'));
  const src = join(root, 'apps', 'web', 'src');
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, 'page.tsx'), 'export const page = 1;\n');
  writeFileSync(join(src, 'page.test.ts'), 'ignored\n');
  const first = mobileCodeStamp(root, ['apps/web/src']);
  const again = mobileCodeStamp(root, ['apps/web/src']);
  assert.equal(first, again);
  assert.equal(first.length, 64);
  writeFileSync(join(src, 'page.test.ts'), 'still ignored\n');
  assert.equal(mobileCodeStamp(root, ['apps/web/src']), first);
  writeFileSync(join(src, 'page.tsx'), 'export const page = 2;\n');
  assert.notEqual(mobileCodeStamp(root, ['apps/web/src']), first);
});

test('store links fall back when the config file is absent, and env wins', () => {
  const root = mkdtempSync(join(tmpdir(), 'mobile-links-'));
  const fallback = readMobileStoreLinks(root, {});
  assert.match(fallback.androidUrl, /play\.google\.com/);
  assert.match(fallback.iosUrl, /apple\.com/);
  const over = readMobileStoreLinks(root, { MOBILE_IOS_URL: 'https://apps.apple.com/app/id123', MOBILE_ANDROID_URL: 'https://play.google.com/store/apps/details?id=x' });
  assert.equal(over.iosUrl, 'https://apps.apple.com/app/id123');
  assert.equal(over.androidUrl, 'https://play.google.com/store/apps/details?id=x');
});
