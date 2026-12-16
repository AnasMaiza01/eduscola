import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { activePasswordPolicy, validatePassword } from '@eduscola/contracts';
import { AuthService } from '../auth/auth.service';
import { CoreClient } from '../core-client.service';

/**
 * First-run of a local installation. No session exists yet, so the request
 * must carry the setup token that the core process wrote under LOCAL_DATA_DIR
 * (header `X-Setup-Token`). After the first account exists, completion is
 * refused. Cloud answers that setup is not required and refuses the POST.
 *
 * The password is checked and hashed here. Only the hash crosses the bus.
 */
@Controller('setup')
export class SetupController {
  constructor(
    private readonly core: CoreClient,
    private readonly auth: AuthService,
  ) {}

  @Get('status')
  async status() {
    return this.core.getSetupStatus();
  }

  @Post()
  async complete(
    @Body() body: Record<string, unknown> | undefined,
    @Headers('x-setup-token') headerToken?: string,
  ) {
    const raw = body ?? {};
    const setupToken = (headerToken && headerToken.trim()) || (typeof raw.setupToken === 'string' ? raw.setupToken : '');
    const institutionName = typeof raw.institutionName === 'string' ? raw.institutionName.trim() : '';
    const institutionCode = typeof raw.institutionCode === 'string' ? raw.institutionCode.trim().toLowerCase() : '';
    const adminEmail = typeof raw.adminEmail === 'string' ? raw.adminEmail.trim().toLowerCase() : '';
    const adminPassword = typeof raw.adminPassword === 'string' ? raw.adminPassword : '';
    const adminFullName = typeof raw.adminFullName === 'string' ? raw.adminFullName.trim() : undefined;
    const timezone = typeof raw.timezone === 'string' ? raw.timezone.trim() : undefined;
    const orgType = typeof raw.orgType === 'string' ? raw.orgType.trim() : undefined;
    const country = typeof raw.country === 'string' ? raw.country.trim() : undefined;
    const language = typeof raw.language === 'string' ? raw.language.trim() : undefined;

    const policy = activePasswordPolicy();
    const checked = validatePassword(adminPassword, {
      ...policy,
      blockCommon: true,
      minLength: Math.max(policy.minLength, 12),
    });
    if (!checked.ok) throw new BadRequestException(checked.errors[0] ?? 'password is too weak');
    if (adminPassword.toLowerCase() === adminEmail.toLowerCase()) {
      throw new BadRequestException('Password must not match the email address.');
    }

    const passwordHash = await this.auth.hashPassword(adminPassword);
    try {
      const result = await this.core.completeLocalSetup({
        setupToken,
        institutionName,
        institutionCode,
        adminEmail,
        passwordHash,
        userId: uuid(),
        adminFullName,
        timezone,
        orgType,
        country,
        language,
      });
      return { ok: true, tenantId: result.tenantId, userId: result.userId, role: result.role, email: adminEmail };
    } catch (err) {
      const message = (err as Error).message || 'setup failed';
      if (/not available/i.test(message)) throw new NotFoundException(message);
      if (/token/i.test(message)) throw new UnauthorizedException('setup token is invalid');
      if (/already complete/i.test(message)) throw new ConflictException(message);
      throw new BadRequestException(message);
    }
  }
}
