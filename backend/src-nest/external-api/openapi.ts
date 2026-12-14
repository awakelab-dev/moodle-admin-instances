/**
 * Contrato OpenAPI 3.1 de la API para sistemas, escrito a mano: es un
 * contrato con otros equipos, así que cambia solo a propósito (y si se rompe
 * algo, con /api/v2). Mantenerlo al día con external-api.service.ts.
 */
const str = { type: 'string' };
const strN = { type: ['string', 'null'] };
const int = { type: 'integer' };
const intN = { type: ['integer', 'null'] };
const numN = { type: ['number', 'null'] };
const bool = { type: 'boolean' };
const instant = { type: 'string', format: 'date-time' };
const instantN = { type: ['string', 'null'], format: 'date-time' };
const dayN = { type: ['string', 'null'], format: 'date', description: 'AAAA-MM-DD, hora de Madrid' };
const personal = (kind: string, schema: object) => ({
  ...schema,
  'x-personal': kind,
  description: `Dato personal (${kind}): seudonimizado si la clave es anonimizada.`,
});

const page = (item: string) => ({
  type: 'object',
  required: ['data', 'nextCursor'],
  properties: {
    data: { type: 'array', items: { $ref: `#/components/schemas/${item}` } },
    nextCursor: { ...strN, description: 'Cursor de la siguiente página; null en la última.' },
  },
});

const pageParams = (withChangedSince = true) => [
  { $ref: '#/components/parameters/code' },
  ...(withChangedSince ? [{ $ref: '#/components/parameters/changedSince' }] : []),
  { $ref: '#/components/parameters/courseId' },
  { $ref: '#/components/parameters/cursor' },
  { $ref: '#/components/parameters/limit' },
];

const errors = {
  '400': { $ref: '#/components/responses/Problem' },
  '401': { $ref: '#/components/responses/Problem' },
  '403': { $ref: '#/components/responses/Problem' },
  '404': { $ref: '#/components/responses/Problem' },
  '503': { $ref: '#/components/responses/Problem' },
};

const platformRoute = (summary: string, item: string, description?: string) => ({
  get: {
    summary,
    ...(description ? { description } : {}),
    parameters: pageParams(),
    responses: {
      '200': { description: 'Página', content: { 'application/json': { schema: page(item) } } },
      ...errors,
    },
  },
});

export const OPENAPI_DOCUMENT = {
  openapi: '3.1.0',
  info: {
    title: 'Moodle Insights · API para sistemas',
    version: '1.0.0',
    description:
      'Lectura de lo que Moodle Insights sabe de cada plataforma Moodle del grupo. Solo lectura, con clave de ' +
      'cliente (Authorization: Bearer mik_...). Ids de Moodle en bruto: solo valen dentro de su plataforma. ' +
      'Una clave anonimizada recibe la misma forma con los datos personales (x-personal) seudonimizados de forma ' +
      'determinista. Errores en RFC 9457 (application/problem+json).',
  },
  servers: [{ url: '/api/v1' }],
  security: [{ apiKey: [] }],
  paths: {
    '/platforms': {
      get: {
        summary: 'Plataformas que ve la clave',
        responses: {
          '200': {
            description: 'Plataformas',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['data'],
                  properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Platform' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Problem' },
        },
      },
    },
    '/platforms/{code}/courses': platformRoute('Cursos', 'Course'),
    '/platforms/{code}/enrollments': platformRoute('Matrículas (alumno y curso)', 'Enrollment'),
    '/platforms/{code}/activity-completions': platformRoute(
      'Finalización de cada actividad',
      'ActivityCompletion',
      'Fase B: todavía siempre vacía.',
    ),
    '/platforms/{code}/daily-activity': {
      get: {
        summary: 'Actividad diaria por alumno y curso',
        description: 'Fase C: todavía siempre vacía.',
        parameters: [
          { $ref: '#/components/parameters/code' },
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
          { $ref: '#/components/parameters/courseId' },
          { $ref: '#/components/parameters/cursor' },
          { $ref: '#/components/parameters/limit' },
        ],
        responses: {
          '200': { description: 'Página', content: { 'application/json': { schema: page('DailyActivity') } } },
          ...errors,
        },
      },
    },
    '/platforms/{code}/zoom-sessions': platformRoute(
      'Sesiones de Zoom celebradas (mod_zoom)',
      'ZoomSession',
      'Una ocurrencia de una reunión. Llegan vía el plugin local_insightsattendance de cada Moodle.',
    ),
    '/platforms/{code}/zoom-participants': platformRoute(
      'Conexiones a sesiones de Zoom',
      'ZoomParticipant',
      'Un tramo de conexión: una persona que entra y sale dos veces tiene dos filas. changedSince filtra por su sesión.',
    ),
  },
  components: {
    securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', description: 'mik_<prefijo>_<secreto>' } },
    parameters: {
      code: { name: 'code', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,31}$' } },
      changedSince: {
        name: 'changedSince',
        in: 'query',
        description: 'Solo filas con changedAt posterior (ISO 8601).',
        schema: { type: 'string', format: 'date-time' },
      },
      courseId: { name: 'courseId', in: 'query', schema: { type: 'integer' } },
      cursor: { name: 'cursor', in: 'query', schema: { type: 'string' } },
      limit: { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500, default: 100 } },
    },
    responses: {
      Problem: {
        description: 'Error (RFC 9457)',
        content: {
          'application/problem+json': {
            schema: {
              type: 'object',
              properties: { type: str, title: str, status: int, detail: str },
            },
          },
        },
      },
    },
    schemas: {
      Platform: {
        type: 'object',
        required: ['code', 'status', 'lastSyncedAt'],
        properties: {
          code: str,
          status: { type: 'string', enum: ['available', 'unavailable'] },
          lastSyncedAt: { ...instantN, description: 'Fin de la última sincronización nocturna.' },
          name: str,
          url: str,
          slug: str,
          provider: strN,
          clientName: strN,
          cif: strN,
          hostingPlanKey: strN,
          coursesLastSyncedAt: instantN,
          attendance: {
            type: 'object',
            properties: {
              status: { type: ['string', 'null'], enum: ['ok', 'plugin_missing', 'error', null] },
              lastSyncedAt: instantN,
            },
          },
        },
      },
      Course: {
        type: 'object',
        required: ['platform', 'courseId', 'idnumber', 'startDate', 'endDate', 'changedAt'],
        properties: {
          platform: str,
          courseId: int,
          idnumber: strN,
          startDate: dayN,
          endDate: dayN,
          changedAt: instant,
          startAt: instantN,
          endAt: instantN,
          name: str,
          shortname: str,
          categoryId: int,
          categoryName: str,
          visible: bool,
          averageGradePercent: numN,
          storage: { type: 'object', description: 'Bytes por tipo y desglose.' },
          syncedAt: instant,
        },
      },
      Enrollment: {
        type: 'object',
        required: ['platform', 'courseId', 'userId', 'userIdnumber', 'isActive', 'courseCompletedAt', 'changedAt'],
        properties: {
          platform: str,
          courseId: int,
          userId: int,
          userIdnumber: personal('identifier', strN),
          isActive: bool,
          isActiveKnown: { ...bool, description: 'false = la plataforma no distingue activas de suspendidas.' },
          courseCompletedAt: { ...instantN, description: 'Fase B: todavía siempre null.' },
          changedAt: instant,
          firstname: personal('identifier', str),
          lastname: personal('identifier', str),
          username: personal('identifier', str),
          email: personal('contact', str),
          roles: { type: 'array', items: str },
          firstAccessAt: instantN,
          lastAccessAt: instantN,
          lastCourseAccessAt: instantN,
          activitiesCompleted: intN,
          activitiesTotal: intN,
          evaluationsCompleted: intN,
          evaluationsTotal: intN,
          finalGrade: strN,
          coursePercentage: strN,
          courseScoreOutOf10: strN,
          forumMessageCount: intN,
          gradeItems: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                itemName: str,
                gradeFormatted: str,
                percentageFormatted: str,
                scoreOutOf10: str,
                feedback: personal('sensitive', str),
              },
            },
          },
          syncedAt: instant,
        },
      },
      ActivityCompletion: {
        type: 'object',
        properties: {
          platform: str,
          courseId: int,
          userId: int,
          activityId: int,
          activityType: str,
          isCompleted: bool,
          completedAt: instantN,
          changedAt: instant,
        },
      },
      DailyActivity: {
        type: 'object',
        properties: {
          platform: str,
          courseId: int,
          userId: int,
          date: { type: 'string', format: 'date' },
          connectedMinutes: int,
          firstAccessAt: instantN,
          lastAccessAt: instantN,
          actions: int,
        },
      },
      ZoomSession: {
        type: 'object',
        required: ['platform', 'sessionId', 'startAt', 'endAt', 'changedAt'],
        properties: {
          platform: str,
          sessionId: int,
          courseId: { ...intN, description: 'null si la actividad Zoom se borró en Moodle.' },
          cmId: intN,
          zoomId: intN,
          activityName: str,
          meetingId: str,
          uuid: str,
          topic: str,
          webinar: bool,
          startAt: instant,
          endAt: instant,
          durationMinutes: int,
          totalMinutes: int,
          participantsCount: int,
          changedAt: instant,
        },
      },
      ZoomParticipant: {
        type: 'object',
        required: ['platform', 'participantId', 'sessionId', 'joinAt', 'leaveAt', 'durationSeconds', 'changedAt'],
        properties: {
          platform: str,
          participantId: int,
          sessionId: int,
          courseId: intN,
          userId: { ...intN, description: 'null = Zoom no lo casó con un usuario de Moodle.' },
          zoomUserId: personal('identifier', str),
          name: personal('identifier', str),
          email: personal('contact', str),
          joinAt: instant,
          leaveAt: instant,
          durationSeconds: int,
          changedAt: instant,
        },
      },
    },
  },
};
