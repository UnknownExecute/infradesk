import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { ApiController } from './api.controller';
import { AuthController } from './auth.controller';
import { AccessGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { Db } from './db';
import { mcpHandler } from './mcp';
import { PlansService } from './plans.service';
import { realNetwork, type Network } from './network';
import { NETWORK, ScanService } from './scan.service';
import { SupportService } from './support.service';

@Module({})
class AppModule {
  static with(db: Db, network: Network): DynamicModule {
    return {
      module: AppModule,
      controllers: [ApiController, AuthController],
      providers: [AuthService, PlansService, SupportService, ScanService, { provide: NETWORK, useValue: network }, { provide: Db, useValue: db }, { provide: APP_GUARD, useClass: AccessGuard }],
    };
  }
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const isLocal = (url: string) => URL.canParse(url) && LOCAL.has(new URL(url).hostname);

/**
 * Bis InfraDesk auf einem Server läuft, antwortet der Dienst nur diesem Computer. Die Prüfung von Host und
 * Origin verhindert, dass eine fremde Website im Browser über einen Umweg auf die Daten zugreift.
 */
function localOnly(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (isLocal(`http://${req.headers.host}`) && (!origin || isLocal(origin))) return next();
  res.status(403).json({ message: 'InfraDesk ist nur von diesem Computer aus erreichbar.' });
}

export async function createApp(db: Db, webDir?: string, network = realNetwork) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(db, network), { logger: ['error', 'warn'], bodyParser: false });
  app.use(localOnly);
  app.useBodyParser('json', { limit: '20mb' });
  app.use('/mcp', mcpHandler(app.get(AuthService), app.get(PlansService), app.get(SupportService), app.get(ScanService)));
  if (webDir && existsSync(webDir)) app.useStaticAssets(webDir);
  return app;
}
