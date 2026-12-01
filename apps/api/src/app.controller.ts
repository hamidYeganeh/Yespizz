import { Controller, Get, Header } from '@nestjs/common';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health/release')
  @Header('Cache-Control', 'no-store')
  getRunningRelease() {
    return { release: process.env.YESPIZZ_RUNNING_RELEASE ?? null };
  }

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
}
