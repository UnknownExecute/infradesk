import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Me, Need } from './auth.guard';
import type { User } from './auth.service';
import { parse } from './parse';
import { WatchService } from './watch.service';

const Mute = z.object({ key: z.string().max(700), muted: z.boolean() });

@Controller('api')
export class WatchController {
  constructor(@Inject(WatchService) private readonly watch: WatchService) {}

  /** Zahl der offenen Warnungen je Kunde, für die Kundenliste */
  @Get('alerts')
  @Need('user')
  counts(@Me() user: User) {
    return this.watch.counts(user);
  }

  @Get('tenants/:id/alerts')
  @Need('view')
  alerts(@Param('id', ParseUUIDPipe) id: string) {
    return this.watch.alerts(id);
  }

  @Post('tenants/:id/alerts/mute')
  @Need('edit')
  @HttpCode(200)
  mute(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { key, muted } = parse(Mute, body);
    return this.watch.mute(user, id, key, muted);
  }
}
