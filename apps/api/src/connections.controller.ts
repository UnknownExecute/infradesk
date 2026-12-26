import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { CONNECTION_KINDS, EVERY, type ConnectionKind } from '@infradesk/model';
import { z } from 'zod';
import { Me, Need } from './auth.guard';
import type { User } from './auth.service';
import { ConnectionsService } from './connections.service';
import { parse } from './parse';

const kind = z.enum(CONNECTION_KINDS as [ConnectionKind, ...ConnectionKind[]]);
const address = z.string().trim().min(1).max(300);
/** Landet in einer Kopfzeile, deshalb ohne Umbrüche und Sonderzeichen */
const token = z.string().trim().max(500).regex(/^[\x21-\x7e]*$/, 'Der Zugang enthält Zeichen, die dort nicht vorkommen können.');
const agent = z.uuid().optional();
const every = z.literal(EVERY);
const Check = z.object({ kind, address, agent });
const Create = z.object({ kind, address, agent, every: every.default(0), user: token, secret: token.min(1), fingerprint: z.string().regex(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/).optional() });
const Settings = z.object({ every });
const Sites = z.object({ sites: z.array(z.string().max(200)).min(1).max(200) });

@Controller('api/tenants/:id/connections')
export class ConnectionsController {
  constructor(@Inject(ConnectionsService) private readonly connections: ConnectionsService) {}

  @Get()
  @Need('view')
  list(@Param('id', ParseUUIDPipe) id: string) {
    return this.connections.list(id);
  }

  @Post('check')
  @Need('admin')
  @HttpCode(200)
  check(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = parse(Check, body);
    return this.connections.check(id, input.kind, input.address, input.agent);
  }

  @Post()
  @Need('admin')
  create(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.connections.create(user, id, parse(Create, body));
  }

  @Post(':connection/fetch')
  @Need('admin')
  @HttpCode(200)
  fetch(@Param('id', ParseUUIDPipe) id: string, @Param('connection', ParseUUIDPipe) connection: string) {
    return this.connections.fetch(id, connection);
  }

  @Put(':connection/sites')
  @Need('admin')
  chooseSites(@Param('id', ParseUUIDPipe) id: string, @Param('connection', ParseUUIDPipe) connection: string, @Body() body: unknown) {
    return this.connections.chooseSites(id, connection, parse(Sites, body).sites);
  }

  @Put(':connection')
  @Need('admin')
  setEvery(@Param('id', ParseUUIDPipe) id: string, @Param('connection', ParseUUIDPipe) connection: string, @Body() body: unknown) {
    return this.connections.setEvery(id, connection, parse(Settings, body).every);
  }

  @Delete(':connection')
  @Need('admin')
  remove(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Param('connection', ParseUUIDPipe) connection: string) {
    return this.connections.remove(user, id, connection);
  }
}
