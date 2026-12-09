import { Controller, Get, Req } from '@nestjs/common';
import { headerOne, mobileCompatPolicy, mobileUpdateRequired } from './mobile-compat';

/**
 * Public, no tenant. The phone calls this before sign-in. `updateRequired`
 * is the same decision the middleware applies to every other mobile request.
 */
@Controller()
export class MobileAppController {
  @Get('mobile/compatibility')
  compatibility(@Req() req: { headers?: Record<string, unknown> }) {
    const policy = mobileCompatPolicy();
    const headers = req.headers ?? {};
    const updateRequired = mobileUpdateRequired({
      enforce: policy.enforce,
      stamp: policy.stamp,
      userAgent: headerOne(headers['user-agent']),
      compatHeader: headerOne(headers['x-app-compat']),
    });
    return {
      updateRequired,
      message: policy.message,
      androidUrl: policy.androidUrl,
      iosUrl: policy.iosUrl,
    };
  }
}
