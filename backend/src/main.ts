import 'dotenv/config';
import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser = require('cookie-parser');
import { json } from 'express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  const rawOrigins = process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173';
  const allowedOrigins = new Set(
    rawOrigins
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const primaryOrigin = [...allowedOrigins][0] ?? 'http://localhost:5173';

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
  });

  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  const canvasJsonParser = json({ limit: '1mb' });
  const workspaceJsonParser = json({ limit: '128kb' });
  const defaultJsonParser = json({ limit: '16kb' });
  app.use((req: { originalUrl?: string; url?: string }, res: unknown, next: () => void) => {
    const rawPath = req.originalUrl ?? req.url ?? '';
    const pathname = rawPath.split('?')[0];
    if (/^\/api\/workspaces\/[^/]+\/canvas(\/|$)/.test(pathname)) {
      return canvasJsonParser(req as never, res as never, next);
    }
    if (/^\/api\/workspaces\/[^/]+(\/|$)/.test(pathname)) {
      return workspaceJsonParser(req as never, res as never, next);
    }
    return defaultJsonParser(req as never, res as never, next);
  });
  app.use(cookieParser());
  app.use((request: { method: string; headers: { origin?: string } }, _response: unknown, next: () => void) => {
    const origin = request.headers.origin;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && (!origin || !allowedOrigins.has(origin))) {
      if (origin !== primaryOrigin) {
        throw new ForbiddenException('Invalid origin');
      }
    }
    next();
  });
  await app.listen(Number(process.env.PORT ?? 3000));
}

void bootstrap();
