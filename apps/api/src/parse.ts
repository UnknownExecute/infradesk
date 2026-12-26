import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export const title = z.string().trim().min(1).max(200);

export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  const issue = r.error.issues[0]!;
  throw new BadRequestException(`Ungültige Anfrage (${issue.path.join('.')}): ${issue.message}`);
}
