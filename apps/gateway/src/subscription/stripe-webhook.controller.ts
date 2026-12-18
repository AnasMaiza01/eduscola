import { BadRequestException, Controller, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import type { Request } from 'express';
import { CoreClient } from '../core-client.service';

/**
 * Stripe → EduScola. No session: the signature is the credential.
 * The raw body is forwarded unchanged. Core verifies it before any tier write.
 */
@Controller('billing/stripe')
export class StripeWebhookController {
  constructor(private readonly core: CoreClient) {}

  @Post('webhook')
  async webhook(@Req() req: Request) {
    const signature = req.header('stripe-signature') ?? '';
    if (!Buffer.isBuffer(req.body)) {
      throw new BadRequestException('Expected the raw Stripe body');
    }
    try {
      return await this.core.applyStripeWebhook(req.body.toString('base64'), signature);
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      if (message === 'Invalid Stripe signature') throw new BadRequestException(message);
      if (message === 'Stripe billing is not configured') throw new ServiceUnavailableException(message);
      throw new ServiceUnavailableException('Stripe event could not be applied');
    }
  }
}
