import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Body, Controller, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { KINDS } from '@infradesk/model';
import { z } from 'zod';
import { parse, title } from './parse';
import { Me, MyRole, Need } from './auth.guard';
import { AuthService, type Role, type User } from './auth.service';
import { PlansService } from './plans.service';
import { ScanService } from './scan.service';
import { SupportService } from './support.service';

const NewTenant = z.object({ name: title, template: z.enum(['empty', 'demo']) });
const Ai = z.object({ ai: z.enum(['off', 'propose', 'log']) });
const Accept = z.object({ rev: z.number().int() });
const Products = z.string().transform((s) => s.split(',')).pipe(z.array(z.string().regex(/^[a-z0-9][a-z0-9.-]{0,79}$/)).max(200));
const Scan = z.object({ network: z.string().max(40), agent: z.uuid().optional() });
const Ignore = z.object({ key: z.string().max(60), ignored: z.boolean() });
const Changes = z.object({
  changes: z
    .array(
      z.object({
        kind: z.enum(KINDS),
        id: z.string().min(1).max(120),
        base: z.number().int().min(0),
        data: z.record(z.string(), z.unknown()).nullable(),
      }),
    )
    .min(1)
    .max(50_000)
    .refine((list) => new Set(list.map((c) => `${c.kind}/${c.id}`)).size === list.length, 'Jedes Objekt darf nur einmal vorkommen.'),
});

const SCRIPT = new URL('../mcp-stdio.mjs', import.meta.url);

@Controller('api')
export class ApiController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(SupportService) private readonly support: SupportService,
    @Inject(ScanService) private readonly scans: ScanService,
  ) {}

  @Post('tenants')
  @Need('admin')
  createTenant(@Me() user: User, @Body() body: unknown) {
    const { name, template } = parse(NewTenant, body);
    return this.plans.createTenant(user, name, template);
  }

  @Get('tenants/:id/plan')
  @Need('view')
  async plan(@MyRole() role: Role, @Param('id', ParseUUIDPipe) id: string) {
    return { ...(await this.plans.plan(id)), role };
  }

  @Get('tenants/:id/version')
  @Need('view')
  async version(@MyRole() role: Role, @Param('id', ParseUUIDPipe) id: string) {
    return { ...(await this.plans.version(id)), role };
  }

  @Post('tenants/:id/changes')
  @Need('edit')
  @HttpCode(200)
  change(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.plans.change(user, 'ui', id, parse(Changes, body).changes);
  }

  @Get('tenants/:id/log')
  @Need('view')
  log(@Param('id', ParseUUIDPipe) id: string, @Query('before') before?: string) {
    return this.plans.log(id, before === undefined ? undefined : parse(z.coerce.number().int().min(0).max(2 ** 31 - 1), before));
  }

  @Get('support')
  @Need('user')
  cycles(@Query('products') products: unknown) {
    return this.support.cycles(parse(Products, products));
  }

  /** Was der Benutzer braucht, um sein KI-Programm zu verbinden */
  @Get('ai-setup')
  @Need('user')
  aiSetup() {
    return { script: this.auth.config.server ? null : fileURLToPath(SCRIPT) };
  }

  /** Auf einem Server gibt es das Verbindungsprogramm für Claude Desktop zum Herunterladen. */
  @Get('mcp-stdio.mjs')
  @Need('user')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="mcp-stdio.mjs"')
  script() {
    return readFile(SCRIPT, 'utf8');
  }

  @Put('tenants/:id/ai')
  @Need('admin')
  async setAi(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const tenant = await this.plans.setAi(id, parse(Ai, body).ai);
    await this.auth.record(user, `KI-Zugriff auf ${tenant.name}: ${{ off: 'aus', propose: 'vorschlagen', log: 'vorschlagen und Wartung eintragen' }[tenant.ai]}`);
    return tenant;
  }

  @Get('tenants/:id/proposals')
  @Need('view')
  proposals(@Param('id', ParseUUIDPipe) id: string) {
    return this.plans.proposals(id);
  }

  @Post('tenants/:id/proposals/:proposal/accept')
  @Need('edit')
  @HttpCode(200)
  accept(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Param('proposal', ParseUUIDPipe) proposal: string, @Body() body: unknown) {
    return this.plans.accept(user, id, proposal, parse(Accept, body).rev);
  }

  @Post('tenants/:id/proposals/:proposal/reject')
  @Need('edit')
  @HttpCode(200)
  reject(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Param('proposal', ParseUUIDPipe) proposal: string) {
    return this.plans.close(id, proposal, 'rejected', user.name);
  }

  @Get('tenants/:id/scan')
  @Need('view')
  scan(@Param('id', ParseUUIDPipe) id: string) {
    return this.scans.status(id);
  }

  @Post('tenants/:id/scan')
  @Need('admin')
  startScan(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { network, agent } = parse(Scan, body);
    return this.scans.start(id, network, agent);
  }

  @Post('tenants/:id/scan/stop')
  @Need('admin')
  @HttpCode(200)
  stopScan(@Param('id', ParseUUIDPipe) id: string) {
    return this.scans.stop(id);
  }

  @Post('tenants/:id/scan/ignore')
  @Need('edit')
  @HttpCode(200)
  ignore(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { key, ignored } = parse(Ignore, body);
    return this.scans.ignore(id, key, ignored);
  }

  @Post('tenants/:id/services/check')
  @Need('admin')
  @HttpCode(200)
  checkServices(@Param('id', ParseUUIDPipe) id: string) {
    return this.scans.services(id);
  }
}
