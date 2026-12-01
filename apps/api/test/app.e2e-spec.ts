import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from './../src/app.module.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('reports the running release without allowing proxies to cache it', async () => {
    const release = 'a'.repeat(40);
    vi.stubEnv('YESPIZZ_RUNNING_RELEASE', release);
    try {
      await request(app.getHttpServer())
        .get('/health/release')
        .expect('Cache-Control', 'no-store')
        .expect(200, { release });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  afterEach(async () => {
    await app.close();
  });
});
