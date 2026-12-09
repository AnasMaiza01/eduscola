import { Injectable, NestMiddleware } from '@nestjs/common';
import { headerOne, mobileCompatPathOpen, mobileCompatPolicy, mobileUpdateBody, mobileUpdateRequired } from './mobile-compat';

/**
 * Blocks the installed Android and iOS apps once a production deploy has
 * changed the product source they were built against. The web SPA does not
 * send `X-App-Compat` and does not use the mobile User-Agent, so it is untouched.
 * The compatibility route stays open so the phone can show the store links.
 */
@Injectable()
export class MobileAppMiddleware implements NestMiddleware {
  use(req: any, res: any, next: () => void): void {
    const path = String(req.path || req.url || '');
    if (mobileCompatPathOpen(path)) return next();
    const policy = mobileCompatPolicy();
    const headers = req.headers ?? {};
    if (
      !mobileUpdateRequired({
        enforce: policy.enforce,
        stamp: policy.stamp,
        userAgent: headerOne(headers['user-agent']),
        compatHeader: headerOne(headers['x-app-compat']),
      })
    ) {
      return next();
    }
    res.status(426).json(mobileUpdateBody(policy));
  }
}
