import { Body, Controller, Get, Param, Post, Query, Req, UseFilters, UseGuards } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { ApiClientGuard, ApiScopeRequired } from './api-client.guard';
import { ExternalApiService, PageQuery } from './external-api.service';
import { OPENAPI_DOCUMENT } from './openapi';
import { ProblemFilter } from './problem';

/**
 * API para sistemas: /api/v1/... (el prefijo /api lo pone main.ts). Solo
 * lectura, con clave de cliente (ver ApiClientGuard), nunca con la sesión de
 * un usuario de la web. Contrato en openapi.ts (servido en /api/v1/openapi.json)
 * y explicado en docs/external-api.md.
 */
@Public()
@Controller('v1')
@UseFilters(ProblemFilter)
export class ExternalApiController {
  constructor(private api: ExternalApiService) {}

  /** Contrato OpenAPI (sin datos, así que sin clave). */
  @Get('openapi.json')
  openapi() {
    return OPENAPI_DOCUMENT;
  }

  /** Cualquier clave válida: es la puerta de entrada (solo lista las plataformas que la clave ve). */
  @Get('platforms')
  @UseGuards(ApiClientGuard)
  platforms(@Req() req: any) {
    return this.api.platforms(req.apiClient);
  }

  /** Cursos de la plataforma, paginados. */
  @Get('platforms/:code/courses')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('courses')
  courses(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.courses(req.apiClient, code, query);
  }

  /** Matrículas (usuario-curso-rol) de la plataforma. */
  @Get('platforms/:code/enrollments')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('enrollments')
  enrollments(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.enrollments(req.apiClient, code, query);
  }

  /** Finalización de cada actividad del curso, por alumno. */
  @Get('platforms/:code/activity-completions')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('activity-completions')
  activityCompletions(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.activityCompletions(req.apiClient, code, query);
  }

  /** Actividad diaria agregada por usuario/curso. */
  @Get('platforms/:code/daily-activity')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('daily-activity')
  dailyActivity(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.dailyActivity(req.apiClient, code, query);
  }

  /** Sesiones de Zoom sincronizadas para la plataforma. */
  @Get('platforms/:code/zoom-sessions')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('zoom-sessions')
  zoomSessions(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.zoomSessions(req.apiClient, code, query);
  }

  /** Participantes de las sesiones de Zoom (asistencia real, no solo inscritos). */
  @Get('platforms/:code/zoom-participants')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('zoom-participants')
  zoomParticipants(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.zoomParticipants(req.apiClient, code, query);
  }

  /** Itinerarios formativos de Control Asistencia. */
  @Get('platforms/:code/attendance-itineraries')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('attendance-itineraries')
  attendanceItineraries(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.attendanceItineraries(req.apiClient, code, query);
  }

  /** Cursos de Control Asistencia (distintos de los cursos de Moodle). */
  @Get('platforms/:code/attendance-courses')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('attendance-courses')
  attendanceCourses(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.attendanceCourses(req.apiClient, code, query);
  }

  /** Resultados de asistencia calculados (% asistencia por alumno/curso). */
  @Get('platforms/:code/attendance-results')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('attendance-results')
  attendanceResults(@Req() req: any, @Param('code') code: string, @Query() query: PageQuery) {
    return this.api.attendanceResults(req.apiClient, code, query);
  }

  /**
   * Busca cuentas de Moodle por idnumber, EN VIVO (no datos sincronizados).
   * POST porque acepta una lista de idnumbers, no parámetros de paginación.
   */
  @Post('platforms/:code/users/lookup')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('users-lookup')
  usersLookup(@Req() req: any, @Param('code') code: string, @Body() body: { idnumbers?: string[] }) {
    return this.api.usersLookup(req.apiClient, code, body?.idnumbers ?? []);
  }

  /** Estado en vivo (no sincronizado) de cada plataforma visible para esta clave: si responde, versión y funciones habilitadas. */
  @Get('site-status')
  @UseGuards(ApiClientGuard)
  @ApiScopeRequired('site-status')
  siteStatus(@Req() req: any) {
    return this.api.siteStatus(req.apiClient);
  }
}
