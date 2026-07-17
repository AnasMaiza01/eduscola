import { Controller, Get, Req, Res } from '@nestjs/common';
import { metricsContentType, metricsEnabled, renderMetrics } from '@eduscola/bus';
import { Public } from '../auth/public.decorator';

/**
 * Prometheus scrape target. @Public so no auth guard fires — but the route is
 * protected two ways: in production the gateway is only reachable on the docker
 * `internal` network (Prometheus scrapes it there, never the public edge), and
 * when METRICS_TOKEN is set a matching Bearer/`?token=` is additionally required.
 * Returns 404 when metrics are disabled so nothing leaks about the toggle.
 */
@Controller('metrics')
export class MetricsController {
  @Public()
  @Get()
  async metrics(@Req() req: any, @Res() res: any): Promise<void> {
    if (!metricsEnabled()) {
      res.status(404).send('metrics disabled');
      return;
    }
    const token = process.env.METRICS_TOKEN;
    if (token) {
      const auth = req.headers?.['authorization'] as string | undefined;
      const provided = auth?.startsWith('Bearer ') ? auth.slice(7) : (req.query?.token as string | undefined);
      if (provided !== token) {
        res.status(401).send('unauthorized');
        return;
      }
    }
    res.setHeader('Content-Type', metricsContentType());
    res.send(await renderMetrics());
  }
}
