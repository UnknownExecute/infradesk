import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Me, Need, sessionToken, setSession } from './auth.guard';
import { AuthService, type User } from './auth.service';
import { parse, title } from './parse';
import { SsoService } from './sso.service';
import { PlansService } from './plans.service';

const Name = z.object({ name: title });
const login = z.string().trim().regex(/^[^\s]{2,100}$/, 'ohne Leerzeichen, mindestens 2 Zeichen');
/** Regeln für neue Passwörter prüft der AuthService */
const password = z.string().min(1).max(200);
const Login = z.object({ login: z.string().trim().max(200), password, code: z.string().max(40).optional() });
const Code = z.object({ code: z.string().max(40) });
const Password = z.object({ password: password.optional() });
const Enable = z.object({ login, password });
const Change = z.object({ current: password, next: password });
const Invite = z.object({ token: z.string().max(100) });
const Accept = Invite.extend({ password });
const Account = z.object({
  name: title,
  login,
  admin: z.boolean(),
  disabled: z.boolean(),
  roles: z.record(z.uuid(), z.enum(['view', 'edit'])),
});

@Controller('api')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(SsoService) private readonly sso: SsoService,
  ) {}

  @Get('state')
  @Need('public')
  async state(@Req() req: Request, @Me() user?: User) {
    const complete = !!user && this.auth.complete(user);
    const login = await this.auth.active();
    return {
      login,
      server: this.auth.config.server,
      secondRequired: this.auth.config.secondRequired,
      user: user ?? null,
      /** Angemeldet, aber der zweite Faktor fehlt noch */
      setup: !!user && !complete,
      /** Über SSO angemeldet, aber der Code aus der App fehlt noch */
      waiting: login && !user && !!(await this.auth.waiting(sessionToken(req, this.auth.config.cookie))),
      sso: login ? await this.sso.offered() : [],
      tenants: complete ? await this.plans.tenants(user) : [],
    };
  }

  /** Beim ersten Start legt das den Benutzer an. */
  @Put('me')
  @Need('public')
  saveMe(@Me() user: User | undefined, @Body() body: unknown) {
    return this.auth.saveName(user, parse(Name, body).name);
  }

  @Post('auth/enable')
  @Need('public')
  @HttpCode(200)
  async enable(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { login, password } = parse(Enable, body);
    return this.signIn(res, await this.auth.enable(login, password));
  }

  @Post('auth/login')
  @Need('public')
  @HttpCode(200)
  async login(@Req() req: Request, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { login, password, code } = parse(Login, body);
    const session = await this.auth.login(login, password, code, req.ip ?? '');
    return session ? this.signIn(res, session) : { code: true };
  }

  @Post('auth/logout')
  @Need('public')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(sessionToken(req, this.auth.config.cookie));
    res.clearCookie(this.auth.config.cookie, { path: '/', secure: this.auth.config.https });
    return {};
  }

  @Post('auth/password')
  @Need('user')
  @HttpCode(200)
  async password(@Me() user: User, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { current, next } = parse(Change, body);
    return this.signIn(res, await this.auth.changePassword(user, current, next));
  }

  @Post('auth/invite')
  @Need('public')
  @HttpCode(200)
  async invite(@Body() body: unknown) {
    const user = await this.auth.invite(parse(Invite, body).token);
    return { name: user.name, login: user.login, sso: this.auth.mayAcceptBySso(user) };
  }

  @Post('auth/accept')
  @Need('public')
  @HttpCode(200)
  async accept(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { token, password } = parse(Accept, body);
    const session = await this.auth.acceptInvite(token, password);
    return session ? this.signIn(res, session) : {};
  }

  @Post('auth/second/start')
  @Need('signed-in')
  @HttpCode(200)
  startSecond(@Me() user: User, @Body() body: unknown) {
    return this.auth.startSecond(user, parse(Password, body).password);
  }

  @Post('auth/second/finish')
  @Need('signed-in')
  @HttpCode(200)
  async finishSecond(@Me() user: User, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { codes, session } = await this.auth.finishSecond(user, parse(Code, body).code);
    this.signIn(res, session);
    return { codes };
  }

  @Post('auth/second/remove')
  @Need('user')
  @HttpCode(200)
  removeSecond(@Me() user: User, @Body() body: unknown) {
    return this.auth.removeSecond(user, parse(Password, body).password ?? '');
  }

  @Get('users')
  @Need('admin')
  users() {
    return this.auth.accounts();
  }

  @Post('users')
  @Need('admin')
  createUser(@Me() user: User, @Body() body: unknown) {
    return this.auth.createAccount(user, parse(Account, body));
  }

  @Put('users/:user')
  @Need('admin')
  updateUser(@Me() user: User, @Param('user', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.auth.updateAccount(user, id, parse(Account, body));
  }

  @Post('users/:user/invite')
  @Need('admin')
  renewInvite(@Me() user: User, @Param('user', ParseUUIDPipe) id: string) {
    return this.auth.renewInvite(user.name, id);
  }

  @Post('users/:user/second/reset')
  @Need('admin')
  @HttpCode(200)
  resetSecond(@Me() user: User, @Param('user', ParseUUIDPipe) id: string) {
    return this.auth.resetSecond(user.name, id);
  }

  @Get('access-log')
  @Need('admin')
  log() {
    return this.auth.log();
  }

  @Get('ai-keys')
  @Need('user')
  aiKeys(@Me() user: User) {
    return this.auth.aiKeys(user);
  }

  @Post('ai-keys')
  @Need('user')
  createAiKey(@Me() user: User, @Body() body: unknown) {
    return this.auth.createAiKey(user, parse(Name, body).name);
  }

  @Delete('ai-keys/:key')
  @Need('user')
  removeAiKey(@Me() user: User, @Param('key', ParseUUIDPipe) id: string) {
    return this.auth.removeAiKey(user, id);
  }

  private signIn(res: Response, token: string) {
    setSession(res, this.auth.config, token);
    return {};
  }
}
