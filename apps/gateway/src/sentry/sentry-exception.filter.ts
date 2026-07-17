import { ArgumentsHost, Catch, HttpException, HttpStatus } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { captureError } from '@eduscola/bus';

/**
 * Reports SERVER errors (5xx / unhandled) to Sentry, then delegates to Nest's
 * default exception handling so the HTTP response is unchanged. 4xx are client
 * faults and are NOT reported. Only registered when Sentry is enabled, so it is
 * a no-op addition otherwise.
 */
@Catch()
export class SentryExceptionFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) captureError(exception);
    super.catch(exception, host);
  }
}
