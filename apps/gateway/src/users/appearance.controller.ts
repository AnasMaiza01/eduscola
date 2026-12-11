import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Put, Req, UseGuards } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { SetUserAppearanceSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { UserClaims } from '../auth/auth.service';
import { CoreClient } from '../core-client.service';

/**
 * Profile photo and cover of an account (feedback #737).
 *
 * Any signed-in person edits their own (`/users/me/appearance`). An Admin edits
 * any member of this school, including themselves. The images live on the
 * account, so an Admin who has no student or teacher row still has a face.
 */
@Controller('users')
@UseGuards(AuthGuard)
export class UserAppearanceController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
  ) {}

  @Get('me/appearance')
  async mine(@Req() req: { user?: UserClaims }) {
    return { appearance: await this.read(this.self(req)) };
  }

  @Put('me/appearance')
  async updateMine(@Req() req: { user?: UserClaims }, @Body() body: unknown) {
    return { appearance: await this.write(this.self(req), body) };
  }

  @Get(':userId/appearance')
  async one(@Req() req: { user?: UserClaims }, @Param('userId') userId: string) {
    await this.assertMember(req, userId);
    return { appearance: await this.read(userId) };
  }

  @Put(':userId/appearance')
  async updateOne(@Req() req: { user?: UserClaims }, @Param('userId') userId: string, @Body() body: unknown) {
    await this.assertMember(req, userId);
    if (req.user?.role !== 'Admin' && req.user?.userId !== userId) {
      throw new ForbiddenException('only an administrator may change another person\'s photo');
    }
    return { appearance: await this.write(userId, body) };
  }

  private self(req: { user?: UserClaims }): string {
    const id = req.user?.userId;
    if (!id) throw new ForbiddenException('missing user');
    return id;
  }

  /** The target must be a member of this school. A stranger's id is a 404. */
  private async assertMember(req: { user?: UserClaims }, userId: string): Promise<void> {
    if (req.user?.userId === userId) return;
    if (req.user?.role !== 'Admin') throw new ForbiddenException('only an administrator may open another person\'s photo');
    let member;
    try {
      member = await this.core.getUserForTenant(userId, this.context.get().tenantId);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    if (!member) throw new NotFoundException('user not found');
  }

  private async read(userId: string) {
    try {
      const appearance = await this.core.getUserAppearance(userId);
      if (!appearance) throw new NotFoundException('user not found');
      return appearance;
    } catch (e) {
      return this.rethrow(e);
    }
  }

  private async write(userId: string, body: unknown) {
    const parsed = SetUserAppearanceSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid image');
    const d = parsed.data;
    try {
      const appearance = await this.core.setUserAppearance(userId, {
        ...(d.clearPhoto ? { clearPhoto: true } : {}),
        ...(d.photo && d.thumbnail ? { photo: d.photo, thumbnail: d.thumbnail } : {}),
        ...(d.clearCover ? { clearCover: true } : {}),
        ...(d.cover ? { cover: d.cover } : {}),
      });
      if (!appearance) throw new NotFoundException('user not found');
      return appearance;
    } catch (e) {
      return this.rethrow(e);
    }
  }

  private rethrow(e: unknown): never {
    if (e instanceof NotFoundException || e instanceof BadRequestException || e instanceof ForbiddenException) throw e;
    const msg = (e as Error).message ?? 'appearance failed';
    if (/not found/i.test(msg)) throw new NotFoundException('user not found');
    throw new BadRequestException(msg);
  }
}
