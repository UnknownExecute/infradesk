import { BadRequestException, type CanActivate, type ExecutionContext, ForbiddenException, Inject, Injectable, NotFoundException, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { AgentsService } from './agents.service';
import { AuthService, type Role, type User } from './auth.service';
import type { Config } from './config';

/** Wer eine Adresse aufrufen darf. 'agent' ist ein Programm beim Kunden mit eigenem Schlüssel. 'signed-in' geht auch vor dem Einrichten des zweiten Faktors. 'view' und 'edit' gelten für den Kunden in der Adresse. */
export type Access = 'public' | 'agent' | 'signed-in' | 'user' | 'view' | 'edit' | 'admin';
type Checked = Request & { user?: User; role?: Role; agent?: string };

const NEED = 'need';
export const Need = (access: Access) => SetMetadata(NEED, access);
const request = (context: ExecutionContext) => context.switchToHttp().getRequest<Checked>();
export const Me = createParamDecorator((_: unknown, context: ExecutionContext) => request(context).user);
export const MyAgent = createParamDecorator((_: unknown, context: ExecutionContext) => request(context).agent);
export const MyRole = createParamDecorator((_: unknown, context: ExecutionContext) => request(context).role);

export function sessionToken(req: Request, name: string) {
  const start = `${name}=`;
  return req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(start))?.slice(start.length);
}

/** Der Schlüssel steht nur in einem Cookie, das Skripte der Seite nicht lesen können. */
export function setSession(res: Response, { cookie, https }: Config, token: string) {
  res.cookie(cookie, token, { httpOnly: true, secure: https, sameSite: 'strict', path: '/', maxAge: 14 * 864e5 });
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Prüft jede Anfrage. Eine Adresse ohne @Need ist gesperrt. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const need = this.reflector.get<Access | undefined>(NEED, context.getHandler());
    if (!need) throw new ForbiddenException('Diese Adresse ist gesperrt.');
    const req = request(context);
    if (need === 'agent') {
      req.agent = await this.agents.byKey(/^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1]);
      if (!req.agent) throw new UnauthorizedException('Dieser Schlüssel gilt nicht.');
      return true;
    }
    // Die laufende Abfrage eines offenen Fensters hält die Anmeldung nicht am Leben
    const user = await this.auth.bySession(sessionToken(req, this.auth.config.cookie), !/\/(version|alerts)$/.test(req.path));
    req.user = user;
    if (need === 'public') return true;
    if (!user) {
      if (await this.auth.active()) throw new UnauthorizedException('Bitte melde dich an.');
      throw new BadRequestException('Bitte zuerst deinen Namen eintragen.');
    }
    if (need === 'signed-in') return true;
    if (!this.auth.complete(user)) throw new ForbiddenException('Bitte zuerst den zweiten Faktor einrichten.');
    if (need === 'user') return true;
    if (need === 'admin') {
      if (!user.admin) throw new ForbiddenException('Das darf nur ein Administrator.');
      return true;
    }
    const id = String(req.params.id);
    if (!UUID.test(id)) throw new BadRequestException('Diese Kennung ist ungültig.');
    req.role = await this.auth.role(user, id);
    // Verrät nicht, ob es den Kunden gibt
    if (!req.role) throw new NotFoundException('Diesen Kunden gibt es nicht.');
    if (need === 'edit' && req.role !== 'edit') throw new ForbiddenException('Du darfst diesen Kunden nur ansehen.');
    return true;
  }
}
