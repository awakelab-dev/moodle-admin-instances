import { Controller, Get } from '@nestjs/common';
import { Public } from './common/decorators/public.decorator';

// Controller raíz, solo expone el healthcheck.
@Controller()
export class AppController {
  // Ruta pública (sin token) para que el proceso de despliegue/monitorización
  // pueda comprobar que el backend está vivo.
  @Public()
  @Get('health')
  health() {
    return { status: 'ok' };
  }
}
