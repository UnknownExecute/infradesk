import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { build } from 'esbuild';
import type { Request } from 'express';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AgentsService } from './agents.service';
import { Me, MyAgent, Need } from './auth.guard';
import type { User } from './auth.service';
import { parse, title } from './parse';

const Name = z.object({ name: title });
const Hello = z.object({ computer: z.string().max(200), version: z.string().max(40), networks: z.array(z.string().max(40)).max(50) });
const Progress = z.object({ done: z.number().int().min(0), total: z.number().int().min(0) });
const Outcome = z.object({ error: z.string().max(2000).optional(), result: z.unknown() });

/** Eine einzige Datei ohne weitere Abhängigkeiten, damit beim Kunden nur Node.js nötig ist */
let program: Promise<string> | undefined;
const bundle = async () => {
  const out = await build({
    entryPoints: [fileURLToPath(new URL('./agent-main.ts', import.meta.url))], bundle: true, write: false, platform: 'node', target: 'node22', format: 'esm', legalComments: 'none', logLevel: 'error',
  });
  return out.outputFiles[0]!.text;
};

@Controller('api')
export class AgentsController {
  constructor(@Inject(AgentsService) private readonly agents: AgentsService) {}

  @Get('tenants/:id/agents')
  @Need('view')
  list(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.list(id);
  }

  @Post('tenants/:id/agents')
  @Need('admin')
  create(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.agents.create(user, id, parse(Name, body).name);
  }

  @Post('tenants/:id/agents/:agent/key')
  @Need('admin')
  renewKey(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Param('agent', ParseUUIDPipe) agent: string) {
    return this.agents.renewKey(user, id, agent);
  }

  @Delete('tenants/:id/agents/:agent')
  @Need('admin')
  remove(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Param('agent', ParseUUIDPipe) agent: string) {
    return this.agents.remove(user, id, agent);
  }

  /** Enthält nichts Geheimes, der Quelltext ist derselbe für alle. */
  @Get('agent/program')
  @Need('public')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="infradesk-programm.mjs"')
  program() {
    program ??= bundle();
    program.catch(() => (program = undefined));
    return program;
  }

  @Post('agent/next')
  @Need('agent')
  @HttpCode(200)
  async next(@MyAgent() agent: string, @Req() req: Request, @Body() body: unknown) {
    const gone = new AbortController();
    req.res!.once('close', () => gone.abort());
    return { work: (await this.agents.next(agent, parse(Hello, body), gone.signal)) ?? null };
  }

  @Post('agent/jobs/:job/progress')
  @Need('agent')
  @HttpCode(200)
  report(@MyAgent() agent: string, @Param('job', ParseUUIDPipe) job: string, @Body() body: unknown) {
    return this.agents.report(agent, job, parse(Progress, body));
  }

  @Post('agent/jobs/:job/result')
  @Need('agent')
  @HttpCode(200)
  finish(@MyAgent() agent: string, @Param('job', ParseUUIDPipe) job: string, @Body() body: unknown) {
    return this.agents.finish(agent, job, parse(Outcome, body));
  }
}
