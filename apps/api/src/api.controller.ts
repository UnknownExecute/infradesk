import { fileURLToPath } from 'node:url';
import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { KINDS } from '@infradesk/model';
import { z } from 'zod';
import { PlansService } from './plans.service';
import { ScanService } from './scan.service';
import { SupportService } from './support.service';

const title = z.string().trim().min(1).max(200);
const Me = z.object({ name: title });
const NewTenant = z.object({ name: title, template: z.enum(['empty', 'demo']) });
const Ai = z.object({ ai: z.enum(['off', 'propose', 'log']) });
const Accept = z.object({ rev: z.number().int() });
const Products = z.string().transform((s) => s.split(',')).pipe(z.array(z.string().regex(/^[a-z0-9][a-z0-9.-]{0,79}$/)).max(200));
const Scan = z.object({ network: z.string().max(40) });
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

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  const issue = r.error.issues[0]!;
  throw new BadRequestException(`Ungültige Anfrage (${issue.path.join('.')}): ${issue.message}`);
}

@Controller('api')
export class ApiController {
  constructor(
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(SupportService) private readonly support: SupportService,
    @Inject(ScanService) private readonly scans: ScanService,
  ) {}

  @Get('state')
  async state() {
    return { user: (await this.plans.me()) ?? null, tenants: await this.plans.tenants() };
  }

  @Put('me')
  saveMe(@Body() body: unknown) {
    return this.plans.saveMe(parse(Me, body).name);
  }

  @Post('tenants')
  async createTenant(@Body() body: unknown) {
    const { name, template } = parse(NewTenant, body);
    return this.plans.createTenant(await this.user(), name, template);
  }

  @Get('tenants/:id/plan')
  plan(@Param('id', ParseUUIDPipe) id: string) {
    return this.plans.plan(id);
  }

  @Get('tenants/:id/version')
  version(@Param('id', ParseUUIDPipe) id: string) {
    return this.plans.version(id);
  }

  @Post('tenants/:id/changes')
  @HttpCode(200)
  async change(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.plans.change(await this.user(), 'ui', id, parse(Changes, body).changes);
  }

  @Get('tenants/:id/log')
  log(@Param('id', ParseUUIDPipe) id: string, @Query('before') before?: string) {
    return this.plans.log(id, before === undefined ? undefined : parse(z.coerce.number().int().min(0).max(2 ** 31 - 1), before));
  }

  @Get('support')
  cycles(@Query('products') products: unknown) {
    return this.support.cycles(parse(Products, products));
  }

  /** Was der Benutzer braucht, um sein KI-Programm zu verbinden */
  @Get('ai-setup')
  aiSetup() {
    return { script: fileURLToPath(new URL('../mcp-stdio.mjs', import.meta.url)) };
  }

  @Put('tenants/:id/ai')
  setAi(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.plans.setAi(id, parse(Ai, body).ai);
  }

  @Get('tenants/:id/proposals')
  proposals(@Param('id', ParseUUIDPipe) id: string) {
    return this.plans.proposals(id);
  }

  @Post('tenants/:id/proposals/:proposal/accept')
  @HttpCode(200)
  async accept(@Param('id', ParseUUIDPipe) id: string, @Param('proposal', ParseUUIDPipe) proposal: string, @Body() body: unknown) {
    return this.plans.accept(await this.user(), id, proposal, parse(Accept, body).rev);
  }

  @Post('tenants/:id/proposals/:proposal/reject')
  @HttpCode(200)
  async reject(@Param('id', ParseUUIDPipe) id: string, @Param('proposal', ParseUUIDPipe) proposal: string) {
    return this.plans.close(id, proposal, 'rejected', (await this.user()).name);
  }

  @Get('tenants/:id/scan')
  scan(@Param('id', ParseUUIDPipe) id: string) {
    return this.scans.status(id);
  }

  @Post('tenants/:id/scan')
  startScan(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.scans.start(id, parse(Scan, body).network);
  }

  @Post('tenants/:id/scan/stop')
  @HttpCode(200)
  stopScan(@Param('id', ParseUUIDPipe) id: string) {
    return this.scans.stop(id);
  }

  @Post('tenants/:id/scan/ignore')
  @HttpCode(200)
  ignore(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { key, ignored } = parse(Ignore, body);
    return this.scans.ignore(id, key, ignored);
  }

  @Post('tenants/:id/services/check')
  @HttpCode(200)
  checkServices(@Param('id', ParseUUIDPipe) id: string) {
    return this.scans.services(id);
  }

  private async user() {
    const user = await this.plans.me();
    if (!user) throw new BadRequestException('Bitte zuerst deinen Namen eintragen.');
    return user;
  }
}
