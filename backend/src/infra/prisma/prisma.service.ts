import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is required');
    // PrismaPg parses TIMESTAMPTZ without converting non-UTC offsets and sends UTC datetimes without offsets,
    // so the PostgreSQL session timezone must be UTC to prevent clock skew against SQL NOW()/DEFAULT now().
    super({ adapter: new PrismaPg({ connectionString, options: '-c timezone=UTC' }) });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
