import { Controller, Get, Redirect, Res } from '@nestjs/common';
import type { Response } from 'express';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');

/** Serves the single-page demo and the example query it links to. */
@Controller()
export class DemoController {
  @Get()
  @Redirect('/demo', 302)
  root(): void {}

  @Get('demo')
  page(@Res() res: Response): void {
    res.sendFile('demo.html', { root: join(ROOT, 'public'), headers: { 'Cache-Control': 'no-cache' } });
  }

  @Get('demo/example-query')
  exampleQuery(@Res() res: Response): void {
    res.type('text/plain; charset=utf-8').sendFile('user-overview.graphql', { root: join(ROOT, 'examples') });
  }
}
