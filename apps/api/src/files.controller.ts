import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Me, Need } from './auth.guard';
import type { User } from './auth.service';
import { FilesService } from './files.service';
import { parse } from './parse';
import { LABEL_FORMATS, type LabelFormat } from './report/labels';
import { ReportService } from './report/report.service';
import { PARTS, type Part } from './report/report';

const MIME = { jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf', other: 'application/octet-stream' } as const;
const Parts = z.string().transform((s) => s.split(',')).pipe(z.array(z.enum(Object.keys(PARTS) as [Part, ...Part[]])).min(1));
const Labels = z.object({
  ids: z.array(z.string().min(1).max(120)).min(1).max(1000),
  format: z.enum(Object.keys(LABEL_FORMATS) as [LabelFormat, ...LabelFormat[]]),
  /** Schon verbrauchte Etiketten auf dem ersten Bogen */
  skip: z.number().int().min(0).max(100),
  origin: z.string().max(200).refine((v) => URL.canParse(v) && /^https?:$/.test(new URL(v).protocol), 'Die Adresse muss mit http:// oder https:// beginnen'),
});

@Controller('api/tenants/:id')
export class FilesController {
  constructor(
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(ReportService) private readonly reports: ReportService,
  ) {}

  @Post('files')
  @Need('edit')
  add(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    if (!Buffer.isBuffer(body)) throw new BadRequestException('Bitte den Inhalt der Datei als application/octet-stream senden.');
    return this.files.add(id, body);
  }

  @Get('files/:file')
  @Need('view')
  async read(@Param('id', ParseUUIDPipe) id: string, @Param('file') file: string, @Req() req: Request, @Res() res: Response) {
    const { name, type } = await this.files.entry(id, file);
    // Der Inhalt ändert sich nie. Der Browser fragt trotzdem jedes Mal, ob er ihn noch zeigen darf.
    res.set({ 'Cache-Control': 'private, no-cache', ETag: `"${file}"` });
    if (req.headers['if-none-match'] === `"${file}"`) return void res.status(304).end();
    // Unbekanntes wird nur heruntergeladen, damit darin nichts ausgeführt werden kann
    send(res, name, MIME[type], await this.files.content(id, file), type !== 'other');
  }

  @Get('report')
  @Need('view')
  async report(@Me() user: User, @Param('id', ParseUUIDPipe) id: string, @Query('parts') parts: unknown, @Res() res: Response) {
    const { name, data } = await this.reports.report(id, user.name, parse(Parts, parts));
    send(res, name, MIME.pdf, data);
  }

  @Post('labels')
  @Need('view')
  @HttpCode(200)
  async labels(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Res() res: Response) {
    const { name, data } = await this.reports.labels(id, parse(Labels, body));
    send(res, name, MIME.pdf, data);
  }
}

function send(res: Response, name: string, type: string, data: Buffer, inline = false) {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  res.set({ 'Content-Type': type, 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}` });
  res.end(data);
}
