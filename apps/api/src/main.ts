import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { z } from 'zod';
import { AppModule } from './app.module';
import { configure } from './configure';

async function main() {
  const port = z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .parse(process.env.API_PORT ?? 3201);
  const app = await NestFactory.create(AppModule);
  configure(app);
  const config = new DocumentBuilder()
    .setTitle('Fulfilment Lab')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
  app.enableShutdownHooks();
  await app.listen(port, process.env.BIND_ADDRESS ?? '127.0.0.1');
}
void main();
