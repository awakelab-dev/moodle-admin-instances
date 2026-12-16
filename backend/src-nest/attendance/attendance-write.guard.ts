import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

// Las rutas de escritura de Control Asistencia (inscripción masiva, reglas
// condicionales, sincronización que crea grupos, alta/baja de cursos…)
// son exclusivas de la sección de itinerarios. Las cuentas de servicio de
// ÁTICA tienen rol limited/admin para leer el dashboard, pero NO deben
// poder llamarlas (decisión de dirección, 2026-12-15). ÁTICA lee Control
// Asistencia por la API de solo lectura /api/v1.
// Se ejecuta después de los guards globales (AuthGuard deja request.user).
export const ATTENDANCE_WRITE_DENIED_USERS = new Set(['svc.atica', 'atica-desarrollo']);

@Injectable()
export class AttendanceWriteGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    if (request.method === 'GET' || request.method === 'HEAD') return true;
    const username = String(request.user?.username ?? '').toLowerCase();
    if (ATTENDANCE_WRITE_DENIED_USERS.has(username)) {
      throw new ForbiddenException('Esta cuenta no puede modificar Control Asistencia.');
    }
    return true;
  }
}
