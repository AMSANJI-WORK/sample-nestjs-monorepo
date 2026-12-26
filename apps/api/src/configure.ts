import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { ErrorFilter } from './common/filters/error.filter';

export function configure(app: INestApplication) {
  app.use((req: Request & { traceId: string }, res: Response, next: NextFunction) => {
    req.traceId = randomUUID();
    res.setHeader('X-Correlation-Id', req.traceId);
    next();
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.useGlobalFilters(new ErrorFilter());
}
