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
      'Vía core_completion_get_activities_completion_status; activityType viene de core_course_get_contents y puede ' +
        'quedar vacío si esa función no está disponible en la plataforma.',
    ),
    '/platforms/{code}/daily-activity': {
      get: {
        summary: 'Actividad diaria por alumno y curso',
        description:
          'Solo de los cursos dados de alta en Control Asistencia: minutos conectados calculados desde el registro ' +
          'de Moodle (plugin local_wsgetlog) sumando los ratos entre acciones seguidas, con un máximo de inactividad ' +
          '(30 min por defecto). Para el resto de cursos no hay filas. Lectura por rango de días (from/to).',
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
    '/platforms/{code}/attendance-itineraries': platformRoute(
      'Itinerarios de Control Asistencia',
      'AttendanceItinerary',
      'courseId filtra por el curso padre de Moodle.',
    ),
    '/platforms/{code}/attendance-courses': platformRoute(
      'Cursos dados de alta en Control Asistencia, con sus reglas por grupo',
      'AttendanceCourse',
    ),
    '/platforms/{code}/attendance-results': platformRoute(
      'Resultado de Control Asistencia por alumno y curso (última sincronización)',
      'AttendanceResult',
    ),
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
    '/platforms/{code}/users/lookup': {
      post: {
        summary: 'Busca cuentas de Moodle por idnumber (EN VIVO)',
        description:
          'A diferencia del resto de la API, esta ruta llama a Moodle en el momento (core_user_get_users_by_field), ' +
          'no sirve datos sincronizados: pensada para cruzar un idnumber externo (p. ej. de Salesforce) con la cuenta ' +
          'de Moodle. Los idnumber que no existan en la plataforma simplemente no aparecen en la respuesta.',
        parameters: [{ $ref: '#/components/parameters/code' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['idnumbers'],
                properties: {
                  idnumbers: {
                    type: 'array',
                    items: str,
                    minItems: 1,
                    maxItems: 200,
                    description: 'Lista de idnumber a buscar en esta plataforma.',
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Cuentas encontradas',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['data'],
                  properties: { data: { type: 'array', items: { $ref: '#/components/schemas/UserLookupResult' } } },
                },
              },
            },
          },
          ...errors,
          '502': { $ref: '#/components/responses/Problem' },
        },
      },
    },
    '/site-status': {
      get: {
        summary: 'Estado en vivo de cada plataforma visible para esta clave',
        description:
          'EN VIVO (core_webservice_get_site_info), no datos sincronizados: una fila por plataforma, con si responde, ' +
          'su versión y qué funciones tiene habilitadas el token de Insights. Pensado para que un sistema externo ' +
          'sepa qué plataformas puede usar antes de llamarlas, no para validar tokens (Insights ya guarda los accesos).',
        responses: {
          '200': {
            description: 'Estado por plataforma',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['data'],
                  properties: { data: { type: 'array', items: { $ref: '#/components/schemas/SiteStatus' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Problem' },
          '403': { $ref: '#/components/responses/Problem' },
        },
      },
    },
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
          courseCompletedAt: {
            ...instantN,
            description: 'Vía core_completion_get_course_completion_status; null si no completado o si la plataforma no tiene habilitada la finalización de curso.',
          },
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
      UserLookupResult: {
        type: 'object',
        required: ['platform', 'id', 'idnumber', 'suspended'],
        properties: {
          platform: str,
          id: { ...int, description: 'Id de la cuenta en el Moodle de esta plataforma.' },
          idnumber: personal('identifier', str),
          username: personal('identifier', strN),
          firstname: personal('identifier', strN),
          lastname: personal('identifier', strN),
          email: personal('contact', strN),
          suspended: bool,
          lastaccess: instantN,
        },
      },
      SiteStatus: {
        type: 'object',
        required: ['platform', 'url', 'available'],
        properties: {
          platform: str,
          sitename: strN,
          url: str,
          release: strN,
          available: bool,
          error: { ...strN, description: 'Solo si available es false: por qué no respondió.' },
          functions: { type: 'array', items: str, description: 'Funciones de Web Service habilitadas en el token de Insights.' },
        },
      },
      DailyActivity: {
        type: 'object',
        required: ['platform', 'courseId', 'userId', 'date', 'connectedMinutes', 'firstAccessAt', 'lastAccessAt', 'actions'],
        properties: {
          platform: str,
          courseId: int,
          userId: int,
          date: { type: 'string', format: 'date' },
          connectedMinutes: int,
          firstAccessAt: instantN,
          lastAccessAt: instantN,
          actions: { ...int, description: 'Eventos del registro de Moodle ese día.' },
          source: { type: 'string', enum: ['control_asistencia'] },
          attendanceCourseId: str,
          groupName: str,
          events: { type: 'array', items: instant, description: 'Instante de cada evento del día.' },
          calculatedAt: instant,
        },
      },
      AttendanceItinerary: {
        type: 'object',
        properties: {
          platform: str,
          itineraryId: str,
          name: str,
          parentCourseId: int,
          entityName: strN,
          cif: strN,
          createdAt: instant,
          changedAt: instant,
        },
      },
      AttendanceCourse: {
        type: 'object',
        properties: {
          platform: str,
          courseId: int,
          attendanceCourseId: str,
          itineraryId: strN,
          shortname: str,
          fullname: str,
          entityName: strN,
          cif: strN,
          startAt: instantN,
          endAt: instantN,
          minMinutes: { ...int, description: 'Minutos mínimos por día (por defecto del curso).' },
          globalThreshold: { ...int, description: '% de asistencia global exigido (por defecto del curso).' },
          totalHours: strN,
          scheduleTime: strN,
          holidays: { type: 'array', items: str },
          sortOrder: int,
          groupRules: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                groupId: int,
                groupName: str,
                startAt: instant,
                endAt: instant,
                scheduleTime: str,
                holidays: { type: 'array', items: str },
                minMinutesPerDay: int,
                globalAttendancePercent: int,
                changedAt: instant,
              },
            },
          },
          registeredAt: instant,
          changedAt: instant,
        },
      },
      AttendanceResult: {
        type: 'object',
        properties: {
          platform: str,
          courseId: int,
          userId: int,
          attendanceCourseId: str,
          groupName: str,
          totalMinutes: int,
          daysWithActivity: int,
          username: personal('identifier', str),
          fullname: personal('identifier', str),
          changedAt: { ...instant, description: 'Cuándo se calculó (sincronización de Control Asistencia).' },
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
