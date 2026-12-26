import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { ApiController } from './api.controller';
import { AuthController } from './auth.controller';
import { AccessGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { Config } from './config';
import { Db } from './db';
import { mcpHandler } from './mcp';
import { PlansService } from './plans.service';
import { realNetwork, type Network } from './network';
import { NETWORK, ScanService } from './scan.service';
import { SupportService } from './support.service';
import { ConnectionsController } from './connections.controller';
import { ConnectionsService } from './connections.service';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';
import { FILE_LIMIT } from '@infradesk/model';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { ReportService } from './report/report.service';
import { Vault } from './vault';
import { WatchController } from './watch.controller';
import { WatchService } from './watch.service';

@Module({})
class AppModule {
  static with(db: Db, network: Network, config: Config, vault: Vault): DynamicModule {
    return {
      module: AppModule,
      controllers: [ApiController, AuthController, ConnectionsController, AgentsController, WatchController, SsoController, FilesController],
      providers: [AuthService, SsoService, PlansService, SupportService, ScanService, ConnectionsService, AgentsService, WatchService, FilesService, ReportService, { provide: Vault, useValue: vault }, { provide: NETWORK, useValue: network }, { provide: Db, useValue: db }, { provide: Config, useValue: config }, { provide: APP_GUARD, useClass: AccessGuard }],
    };
  }
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const isLocal = (url: string) => URL.canParse(url) && LOCAL.has(new URL(url).hostname);

/**
 * Ohne Server antwortet der Dienst nur diesem Computer, sonst nur unter der eingestellten Adresse. Die Prüfung von
 * Host und Origin verhindert, dass eine fremde Website im Browser über einen Umweg auf die Daten zugreift.
 */
const onlyKnown = ({ url }: Config) => (req: Request, res: Response, next: NextFunction) => {
  const { host, origin } = req.headers;
  // Die Prüfung im Container fragt über localhost
  if ((host === url?.host || isLocal(`http://${host}`)) && (!origin || (url ? origin === url.origin : isLocal(origin)))) return next();
  res.status(403).json({ message: url ? `InfraDesk ist nur unter ${url.origin} erreichbar.` : 'InfraDesk ist nur von diesem Computer aus erreichbar.' });
};

const POLICY = [
  "default-src 'self'",
  "img-src 'self' data: https://tile.openstreetmap.org",
  "connect-src 'self' https://nominatim.openstreetmap.org",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const headers = ({ https }: Config) => (_: Request, res: Response, next: NextFunction) => {
  res.set({
    'Content-Security-Policy': POLICY,
    'X-Content-Type-Options': 'nosniff',
    // OpenStreetMap verlangt die Angabe, von welcher Seite die Karte geladen wird
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...(https && { 'Strict-Transport-Security': 'max-age=31536000' }),
  });
  next();
};

export async function createApp(db: Db, webDir?: string, network = realNetwork, config = new Config(), vault = Vault.random()) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(db, network, config, vault), { logger: ['error', 'warn'], bodyParser: false });
  // Davor steht dann genau ein Webserver, der die echte Adresse des Besuchers nennt
  if (config.https) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(headers(config), onlyKnown(config));
  app.use('/api', (_: Request, res: Response, next: NextFunction) => (res.set('Cache-Control', 'no-store'), next()));
  app.useBodyParser('json', { limit: '20mb' });
  app.useBodyParser('raw', { limit: FILE_LIMIT, type: 'application/octet-stream' });
  app.use('/mcp', mcpHandler(app.get(AuthService), app.get(PlansService), app.get(SupportService), app.get(ScanService), app.get(WatchService)));
  if (webDir && existsSync(webDir)) app.useStaticAssets(webDir);
  return app;
}
