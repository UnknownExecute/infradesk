import { Inject, Injectable } from '@nestjs/common';
import { today } from '@infradesk/model';
import { FilesService } from '../files.service';
import { PlansService } from '../plans.service';
import { SupportService } from '../support.service';
import { buildLabels, type LabelInput } from './labels';
import { buildReport, type Part } from './report';

@Injectable()
export class ReportService {
  constructor(
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(SupportService) private readonly support: SupportService,
  ) {}

  async report(tenantId: string, by: string, parts: Part[]) {
    const { doc } = await this.plans.plan(tenantId);
    const cycles = await this.support.cycles(doc.services.flatMap((s) => s.product ?? []));
    const data = await buildReport({ doc, by, today: today(), parts, cycles, photo: (id) => this.files.content(tenantId, id) });
    return { name: `IT-Dokumentation ${doc.company} ${today()}.pdf`, data };
  }

  async labels(tenantId: string, input: Omit<LabelInput, 'tenantId' | 'doc'>) {
    const { doc } = await this.plans.plan(tenantId);
    return { name: `Etiketten ${doc.company}.pdf`, data: await buildLabels({ ...input, tenantId, doc }) };
  }
}
