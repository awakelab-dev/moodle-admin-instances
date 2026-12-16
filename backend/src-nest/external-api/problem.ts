import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';

/** Error de la API para sistemas, como RFC 9457 (application/problem+json). */
export class ProblemException extends HttpException {
  constructor(status: number, title: string, detail?: string) {
    super({ type: 'about:blank', title, status, ...(detail ? { detail } : {}) }, status);
  }
}

/**
 * Convierte cualquier error de las rutas /api/v1 en problem+json. Un error no
 * previsto sale como 500 sin detalle (el detalle va al log, no al cliente).
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse();
    let status = 500;
    let body: Record<string, unknown> = { type: 'about:blank', title: 'Internal Server Error', status: 500 };
    if (exception instanceof ProblemException) {
      status = exception.getStatus();
      body = exception.getResponse() as Record<string, unknown>;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const raw = exception.getResponse() as any;
      const detail = Array.isArray(raw?.message) ? raw.message.join('; ') : raw?.message;
      body = { type: 'about:blank', title: exception.name, status, ...(detail ? { detail: String(detail) } : {}) };
    } else {
      console.error('[external-api]', exception);
    }
    response.status(status).type('application/problem+json').send(JSON.stringify(body));
  }
}
