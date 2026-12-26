import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Me, Need, sessionToken, setSession } from './auth.guard';
import { AuthService, type User } from './auth.service';
import { parse, title } from './parse';
import { CALLBACK, FLOW_MINUTES, SsoService, type Purpose } from './sso.service';

const secret = z.string().trim().min(1).max(1000);
const Create = z.object({ name: title, issuer: z.string().trim().max(500), clientId: z.string().trim().min(1).max(300), secret, mfa: z.boolean() });
const Update = z.object({ name: title, mfa: z.boolean(), secret: secret.optional() });
const Start = z.object({ provider: z.uuid(), invite: z.string().max(100).optional(), only: z.uuid().optional() });
const password = z.string().min(1).max(200);
const Connect = z.object({ provider: z.uuid(), password });
const Password = z.object({ password });
const Code = z.object({ code: z.string().max(40) });

@Controller('api')
export class SsoController {
  constructor(
    @Inject(SsoService) private readonly sso: SsoService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Post('auth/sso/start')
  @Need('public')
  @HttpCode(200)
  start(@Req() req: Request, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { provider, invite, only } = parse(Start, body);
    return this.leave(req, res, provider, { invite, only });
  }

  /** Verbindet das Konto beim Anbieter mit dem angemeldeten Benutzer. */
  @Post('auth/sso/connect')
  @Need('user')
  @HttpCode(200)
  async connect(@Req() req: Request, @Me() user: User, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { provider, password } = parse(Connect, body);
    await this.auth.confirmPassword(user, password);
    return this.leave(req, res, provider, { connect: user.id });
  }

  @Get('auth/sso/callback')
  @Need('public')
  async callback(@Req() req: Request, @Res() res: Response) {
    const { show, session } = await this.sso.finish(new URL(req.originalUrl, this.origin(req)), sessionToken(req, this.flowCookie()));
    res.clearCookie(this.flowCookie(), { path: '/', secure: this.auth.config.https });
    if (session) setSession(res, this.auth.config, session);
    res.redirect(show ? `/#sso=${show}` : '/');
  }

  /** Der Code aus der App, wenn der Anbieter keinen zweiten Faktor prüft */
  @Post('auth/sso/code')
  @Need('public')
  @HttpCode(200)
  async code(@Req() req: Request, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    setSession(res, this.auth.config, await this.auth.finishWaiting(sessionToken(req, this.auth.config.cookie), parse(Code, body).code));
    return {};
  }

  @Get('auth/sso/mine')
  @Need('user')
  mine(@Me() user: User) {
    return this.sso.mine(user);
  }

  @Post('auth/sso/mine/:provider/disconnect')
  @Need('user')
  @HttpCode(200)
  disconnect(@Me() user: User, @Param('provider', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.auth.ssoDisconnect(user, id, parse(Password, body).password);
  }

  @Get('sso/providers')
  @Need('admin')
  async providers(@Req() req: Request) {
    return { ...(await this.sso.list()), redirect: this.origin(req) + CALLBACK };
  }

  @Post('sso/providers')
  @Need('admin')
  create(@Me() user: User, @Body() body: unknown) {
    return this.sso.create(user, parse(Create, body));
  }

  @Put('sso/providers/:provider')
  @Need('admin')
  update(@Me() user: User, @Param('provider', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.sso.update(user, id, parse(Update, body));
  }

  @Delete('sso/providers/:provider')
  @Need('admin')
  remove(@Me() user: User, @Param('provider', ParseUUIDPipe) id: string) {
    return this.sso.remove(user, id);
  }

  private flowCookie() {
    return `${this.auth.config.cookie}-sso`;
  }
  /** Ohne feste Adresse antwortet der Dienst nur auf localhost, `Host` ist also geprüft. */
  private origin(req: Request) {
    return this.auth.config.url?.origin ?? `http://${req.headers.host}`;
  }

  private async leave(req: Request, res: Response, provider: string, purpose: Purpose) {
    const { url, flow } = await this.sso.start(provider, this.origin(req), purpose);
    // Lax statt Strict: Der Browser schickt es mit, wenn er von der fremden Seite zurückkommt
    res.cookie(this.flowCookie(), flow, { httpOnly: true, secure: this.auth.config.https, sameSite: 'lax', path: '/', maxAge: FLOW_MINUTES * 60_000 });
    return { url };
  }
}
