// Cliente HTTP del frontend: envuelve `fetch` con la URL base del backend,
// el token de sesión (Authorization Bearer) y el manejo de sesión expirada
// (401 dispara el evento `auth:expired` que App.jsx escucha para desloguear).
// También expone helpers de sesión (localStorage) y todos los endpoints
// de la API agrupados por área (auth, sync, dashboard, platforms).
export const BASE = `${import.meta.env.VITE_API_URL || ''}/api`;
const AUTH_STORAGE_KEY = 'moodle-admin-session';

function buildPath(path, params = {}) {
  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, value);
    }
  });

  const query = searchParams.toString();
  return query ? `${path}?${query}` : path;
}

// Caché en memoria de corta duración para listados que casi no cambian
// entre navegaciones (plataformas, cursos) — evita repetir la misma
// petición cada vez que el usuario cambia de pestaña. Se invalida sola
// al expirar el TTL, y a mano cuando una acción puede haber cambiado los
// datos (crear/editar/borrar plataforma, lanzar una sincronización).
const memoryCache = new Map();
const CACHE_TTL_MS = 60_000;

function cachedRequest(key, fetcher, ttlMs = CACHE_TTL_MS) {
  const now = Date.now();
  const entry = memoryCache.get(key);
  if (entry && entry.expiresAt > now) {
    return entry.promise;
  }
  const promise = fetcher().catch((err) => {
    memoryCache.delete(key);
    throw err;
  });
  memoryCache.set(key, { promise, expiresAt: now + ttlMs });
  return promise;
}

export function invalidateCache(prefix) {
  for (const key of memoryCache.keys()) {
    if (!prefix || key.startsWith(prefix)) memoryCache.delete(key);
  }
}

async function request(path, options = {}) {
  const session = getStoredAuthSession();
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message = Array.isArray(body.message) ? body.message.join(' ') : body.message;
    const error = new Error(message || body.error || `HTTP ${res.status}`);

    error.status = res.status;
    error.body = body;

    if (res.status === 401 && session?.token && path !== '/auth/login') {
      clearAuthSession();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('auth:expired'));
      }
    }

    throw error;
  }

  if (res.status === 204) return null;

  return res.json();
}

export function getStoredAuthSession() {
  if (typeof window === 'undefined') return null;

  try {
    const rawSession = window.localStorage.getItem(AUTH_STORAGE_KEY);
    return rawSession ? JSON.parse(rawSession) : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(session) {
  if (typeof window === 'undefined') return;

  window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
}

export function clearAuthSession() {
  if (typeof window === 'undefined') return;

  window.localStorage.removeItem(AUTH_STORAGE_KEY);
}

/* ─── Auth ─── */
export async function loginUser(credentials) {
  const session = await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  });

  saveAuthSession(session);
  return session;
}

export const getCurrentUser = () =>
  request('/auth/me', {
    cache: 'no-store',
  });

export const changeOwnPassword = (currentPassword, newPassword) =>
  request('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });

/* ─── Sync ─── */
// Una sola sincronización por plataforma trae TODO (storage + "Cursos y
// Alumnos": matrícula, accesos, calificaciones, foros por alumno). Se puede
// disparar/seguir/cancelar desde Configuración o desde Cursos y Alumnos —
// ambas páginas comparten este mismo estado global.
export const triggerPlatformSync = (id) => request(`/sync/${id}`, { method: 'POST' });
export const cancelSync = () => request('/sync/cancel', { method: 'POST' });
export const getSyncStatus = () => request('/sync/status');

/* ─── Dashboard ─── */
export const getPlatformStorageSummary = (params = {}) =>
  request(buildPath('/dashboard/platforms/summary', params), {
    cache: 'no-store',
  });
export const getPlatformHistory = (params = {}) =>
  request(buildPath('/dashboard/platforms/history', params), {
    cache: 'no-store',
  });
export const getGlobalStorageHistory = () =>
  request('/dashboard/platforms/history/global-storage', {
    cache: 'no-store',
  });
export const getCourses = (params = {}) =>
  cachedRequest(`courses:${JSON.stringify(params)}`, () => request(buildPath('/dashboard/courses', params)));
export const getCourseBreakdown = (courseId, params = {}) =>
  request(buildPath(`/dashboard/courses/${courseId}/breakdown`, params), {
    cache: 'no-store',
  });
export const getCourseAccessReport = (courseId, params = {}) =>
  request(buildPath(`/dashboard/courses/${courseId}/access-report`, params), {
    cache: 'no-store',
  });
export const getCourseGradesReport = (courseId, params = {}) =>
  request(buildPath(`/dashboard/courses/${courseId}/grades-report`, params), {
    cache: 'no-store',
  });
export const getTopUsers = (params = {}) =>
  request(buildPath('/dashboard/users/top', params));
export const getInsights = (params = {}) =>
  request(buildPath('/dashboard/insights', params), {
    cache: 'no-store',
  });

/* ─── Platforms ─── */
export const getPlatforms = () => cachedRequest('platforms', () => request('/platforms', { cache: 'no-store' }));
export const addPlatform = (data) =>
  request('/platforms', { method: 'POST', body: JSON.stringify(data) }).then((result) => {
    invalidateCache('platforms');
    return result;
  });
export const updatePlatform = (id, data) =>
  request(`/platforms/${id}`, { method: 'PUT', body: JSON.stringify(data) }).then((result) => {
    invalidateCache('platforms');
    return result;
  });
export const deletePlatform = (id) =>
  request(`/platforms/${id}`, { method: 'DELETE' }).then((result) => {
    invalidateCache('platforms');
    invalidateCache('courses:');
    return result;
  });
export const testPlatform = (id) =>
  request(`/platforms/${id}/test`, { method: 'POST' });

/* ─── Planes de hosting (BASIC/PROFESSIONAL/EXPERT, con IPC) ─── */
// `year` es opcional — para previsualizar un año futuro (2027, 2028...) sin
// esperar a que llegue de verdad; el backend usa el año real si no se pasa.
export const getHostingPlans = (year) =>
  cachedRequest(`hosting-plans:${year || ''}`, () => request(buildPath('/hosting-plans', year ? { year } : {}), { cache: 'no-store' }));
export const getHostingIpcRates = () =>
  cachedRequest('hosting-ipc-rates', () => request('/hosting-plans/ipc-rates', { cache: 'no-store' }));
export const getHostingExtraGbRate = (year) =>
  cachedRequest(`hosting-extra-gb-rate:${year || ''}`, () =>
    request(buildPath('/hosting-plans/extra-gb-rate', year ? { year } : {}), { cache: 'no-store' }),
  );

/* ─── Planes de hosting (mutaciones, solo superadmin) ─── */
export const createHostingPlan = (data) =>
  request('/hosting-plans', { method: 'POST', body: JSON.stringify(data) }).then((result) => {
    invalidateCache('hosting-plans');
    return result;
  });
export const updateHostingPlan = (key, data) =>
  request(`/hosting-plans/${key}`, { method: 'PATCH', body: JSON.stringify(data) }).then((result) => {
    invalidateCache('hosting-plans');
    return result;
  });
export const deleteHostingPlan = (key) =>
  request(`/hosting-plans/${key}`, { method: 'DELETE' }).then((result) => {
    invalidateCache('hosting-plans');
    return result;
  });
export const upsertHostingIpcRate = (year, ratePercent) =>
  request(`/hosting-plans/ipc-rates/${year}`, { method: 'PUT', body: JSON.stringify({ ratePercent }) }).then((result) => {
    invalidateCache('hosting-plans');
    invalidateCache('hosting-extra-gb-rate');
    invalidateCache('hosting-ipc-rates');
    return result;
  });
export const upsertHostingExtraGbRate = (data) =>
  request('/hosting-plans/extra-gb-rate', { method: 'PUT', body: JSON.stringify(data) }).then((result) => {
    invalidateCache('hosting-extra-gb-rate');
    return result;
  });

/* ─── Users (gestión, solo superadmin) ─── */
export const getUsers = () => request('/users', { cache: 'no-store' });
export const createUser = (data) => request('/users', { method: 'POST', body: JSON.stringify(data) });
export const updateUser = (id, data) => request(`/users/${id}`, { method: 'PUT', body: JSON.stringify(data) });
export const deleteUser = (id) => request(`/users/${id}`, { method: 'DELETE' });

/* ─── Notificaciones (Gestión de Notificaciones, solo superadmin) ─── */
export const getNotificationTriggers = () => request('/notifications/triggers', { cache: 'no-store' });
export const getNotificationTemplates = () => request('/notifications/templates', { cache: 'no-store' });
export const createNotificationTemplate = (data) =>
  request('/notifications/templates', { method: 'POST', body: JSON.stringify(data) });
export const updateNotificationTemplate = (id, data) =>
  request(`/notifications/templates/${id}`, { method: 'PUT', body: JSON.stringify(data) });
export const deleteNotificationTemplate = (id) => request(`/notifications/templates/${id}`, { method: 'DELETE' });
export const getNotificationRules = () => request('/notifications/rules', { cache: 'no-store' });
export const upsertNotificationRule = (data) =>
  request('/notifications/rules', { method: 'POST', body: JSON.stringify(data) });
export const deleteNotificationRule = (id) => request(`/notifications/rules/${id}`, { method: 'DELETE' });
export const upsertNotificationTriggerVariants = (data) =>
  request('/notifications/rules/variants', { method: 'POST', body: JSON.stringify(data) });
export const deleteNotificationTriggerVariants = (trigger, platformId) =>
  request(buildPath('/notifications/rules/variants', { trigger, platformId }), { method: 'DELETE' });
export const getNotificationDeliveryLog = (params = {}) =>
  request(buildPath('/notifications/delivery-log', params), { cache: 'no-store' });
export const generateNotificationsApiKey = (platformId) =>
  request(`/notifications/platforms/${platformId}/api-key`, { method: 'POST' }).then((result) => {
    invalidateCache('platforms');
    return result;
  });
export const revokeNotificationsApiKey = (platformId) =>
  request(`/notifications/platforms/${platformId}/api-key`, { method: 'DELETE' }).then((result) => {
    invalidateCache('platforms');
    return result;
  });
export const getNotificationCustomFieldShortnames = () =>
  request('/notifications/custom-field-shortnames', { cache: 'no-store' });
export const getNotificationPlatformSettings = (platformId) =>
  request(`/notifications/platforms/${platformId}/settings`, { cache: 'no-store' });
export const updateNotificationPlatformSettings = (platformId, data) =>
  request(`/notifications/platforms/${platformId}/settings`, { method: 'PUT', body: JSON.stringify(data) });
export const getNotificationPlatformCourses = (platformId) =>
  request(`/notifications/platforms/${platformId}/courses`, { cache: 'no-store' });
export const getNotificationPlatformCategories = (platformId) =>
  request(`/notifications/platforms/${platformId}/categories`, { cache: 'no-store' });
export const getCourseTriggerOverrides = (platformId, courseId) =>
  request(`/notifications/platforms/${platformId}/courses/${courseId}/trigger-overrides`, { cache: 'no-store' });
export const updateCourseTriggerOverrides = (platformId, courseId, triggers) =>
  request(`/notifications/platforms/${platformId}/courses/${courseId}/trigger-overrides`, {
    method: 'PUT',
    body: JSON.stringify({ triggers }),
  });
export const getNotificationTemplateHistory = (templateId) =>
  request(`/notifications/templates/${templateId}/history`, { cache: 'no-store' });

// Devuelve HTML crudo, no JSON — request() siempre hace res.json(), así que
// esta va por su cuenta pero reutiliza el mismo header de autenticación
// (la ruta exige admin igual que el resto de "Gestión de Notificaciones").
export async function getNotificationEmailDesignPreview(designKey) {
  const session = getStoredAuthSession();
  const res = await fetch(`${BASE}/notifications/email-designs/${designKey}/preview`, {
    headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {},
  });
  if (!res.ok) throw new Error(`No se pudo cargar la vista previa (HTTP ${res.status}).`);
  return res.text();
}

// Igual que la anterior (HTML crudo, no JSON) pero para la vista previa en
// vivo del editor de plantillas: manda el asunto/cuerpo que se está
// escribiendo ahora mismo (sin guardar todavía).
export async function previewNotificationTemplate({ subject, bodyHtml, designKey }) {
  const session = getStoredAuthSession();
  const res = await fetch(`${BASE}/notifications/templates/preview`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
    },
    body: JSON.stringify({ subject, bodyHtml, designKey }),
  });
  if (!res.ok) throw new Error(`No se pudo generar la vista previa (HTTP ${res.status}).`);
  return res.text();
}

/* ─── SCORM (visualizador, solo superadmin) ─── */
export const getScormPackages = () => request('/scorm/packages', { cache: 'no-store' });
export const deleteScormPackage = (id) => request(`/scorm/packages/${id}`, { method: 'DELETE' });

// No usa `request()`: con FormData hay que dejar que el navegador ponga su
// propio Content-Type (multipart/form-data; boundary=...) — si forzamos
// 'application/json' como hace request() por defecto, el backend no puede
// parsear el archivo.
export async function uploadScormPackage(file, name, optimize) {
  const session = getStoredAuthSession();
  const formData = new FormData();
  formData.append('file', file);
  if (name) formData.append('name', name);
  if (optimize) formData.append('optimize', 'true');

  const res = await fetch(`${BASE}/scorm/packages`, {
    method: 'POST',
    headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {},
    body: formData,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message = Array.isArray(body.message) ? body.message.join(' ') : body.message;
    throw new Error(message || body.error || `HTTP ${res.status}`);
  }
  return res.json();
}

/* ─── Seguridad (detector de anomalías, solo superadmin) ─── */
export const getSecurityPatterns = (params = {}) => request(buildPath('/security/patterns', params), { cache: 'no-store' });
export const generateSecurityApiKey = (platformId) =>
  request(`/security/platforms/${platformId}/api-key`, { method: 'POST' }).then((result) => {
    invalidateCache('platforms');
    return result;
  });
export const revokeSecurityApiKey = (platformId) =>
  request(`/security/platforms/${platformId}/api-key`, { method: 'DELETE' }).then((result) => {
    invalidateCache('platforms');
    return result;
  });

/* ─── Asistencia Zoom (sesiones de Zoom, plugin local_insightsattendance) ─── */
export const getZoomAttendancePlatforms = () => request('/zoom-attendance/platforms', { cache: 'no-store' });
export const getZoomAttendanceCourses = (platformId, params = {}) =>
  request(buildPath(`/zoom-attendance/platforms/${platformId}/courses`, params), { cache: 'no-store' });
export const getZoomCourseAttendance = (platformId, courseId, params = {}) =>
  request(buildPath(`/zoom-attendance/platforms/${platformId}/courses/${courseId}`, params), { cache: 'no-store' });
export const getZoomAttendanceSession = (sessionId) =>
  request(`/zoom-attendance/sessions/${sessionId}`, { cache: 'no-store' });
export const syncZoomAttendance = (platformId, full = false) =>
  request(`/zoom-attendance/platforms/${platformId}/sync`, { method: 'POST', body: JSON.stringify({ full }) });

/* ─── Control Asistencia ─── */
export const getAttendanceItineraries = () => request('/attendance/itineraries', { cache: 'no-store' });
export const createAttendanceItinerary = (data) => request('/attendance/itineraries', { method: 'POST', body: JSON.stringify(data) });
export const updateAttendanceItinerary = (id, data) => request(`/attendance/itineraries/${id}`, { method: 'PUT', body: JSON.stringify(data) });
export const deleteAttendanceItinerary = (id) => request(`/attendance/itineraries/${id}`, { method: 'DELETE' });

export const getAttendanceCourses = (itineraryId) => request(buildPath('/attendance/courses', { itineraryId }), { cache: 'no-store' });
export const registerAttendanceCourse = (data) => request('/attendance/courses/register', { method: 'POST', body: JSON.stringify(data) });
export const updateAttendanceCourseSettings = (id, data) => request(`/attendance/courses/${id}/settings`, { method: 'PUT', body: JSON.stringify(data) });
export const reorderAttendanceCourses = (orderedCourseIds) => request('/attendance/courses/order', { method: 'PUT', body: JSON.stringify({ orderedCourseIds }) });
export const syncAttendanceOrderFromMoodle = (data) => request('/attendance/courses/sync-order-from-moodle', { method: 'POST', body: JSON.stringify(data) });
export const deleteAttendanceCourse = (id) => request(`/attendance/courses/${id}`, { method: 'DELETE' });

export const getAttendanceMoodleGroups = (courseId) => request(`/attendance/courses/${courseId}/groups`, { cache: 'no-store' });
export const getAttendanceGroupRules = (courseId) => request(`/attendance/courses/${courseId}/group-rules`, { cache: 'no-store' });
export const upsertAttendanceGroupRule = (courseId, data) => request(`/attendance/courses/${courseId}/group-rules`, { method: 'PUT', body: JSON.stringify(data) });
export const deleteAttendanceGroupRule = (courseId, moodleGroupId) => request(`/attendance/courses/${courseId}/group-rules/${moodleGroupId}`, { method: 'DELETE' });

export const syncAttendanceCourse = (courseId) => request(`/attendance/courses/${courseId}/sync`, { method: 'POST' });
export const getAttendanceDiagnostics = (courseId) => request(`/attendance/courses/${courseId}/diagnostics`, { cache: 'no-store' });
export const getAttendanceActivityRange = (courseId) => request(`/attendance/courses/${courseId}/activity-range`, { cache: 'no-store' });

export const getAttendanceWeeklyReport = (courseId, params) => request(buildPath(`/attendance/courses/${courseId}/reports/weekly`, params), { cache: 'no-store' });
export const getAttendanceDailyReport = (courseId, params) => request(buildPath(`/attendance/courses/${courseId}/reports/daily`, params), { cache: 'no-store' });

async function downloadAttendanceReport(path, filenameFallback) {
  const session = getStoredAuthSession();
  const res = await fetch(`${BASE}${path}`, {
    headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {},
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename=([^;]+)/);
  const filename = match ? match[1].trim() : filenameFallback;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const downloadAttendanceWeeklyExcel = (courseId, params) =>
  downloadAttendanceReport(buildPath(`/attendance/courses/${courseId}/reports/weekly`, { ...params, format: 'xlsx' }), 'Asistencia_Semanal.xlsx');
export const downloadAttendanceDailyExcel = (courseId, params) =>
  downloadAttendanceReport(buildPath(`/attendance/courses/${courseId}/reports/daily`, { ...params, format: 'xlsx' }), 'Asistencia_Diaria.xlsx');

export const getAttendanceMoodleCourses = (platformId) => request(`/attendance/platforms/${platformId}/moodle-courses`, { cache: 'no-store' });
export const getAttendanceEnrolledUsers = (platformId, moodleCourseId) => request(`/attendance/platforms/${platformId}/moodle-courses/${moodleCourseId}/users`, { cache: 'no-store' });
export const bulkEnrolAttendance = (platformId, data) => request(`/attendance/platforms/${platformId}/bulk-enrol`, { method: 'POST', body: JSON.stringify(data) });
export const getAttendanceConditionalRules = (platformId, moodleCourseId) => request(`/attendance/platforms/${platformId}/conditional-rules/${moodleCourseId}`, { cache: 'no-store' });
export const createAttendanceConditionalRule = (platformId, data) => request(`/attendance/platforms/${platformId}/conditional-rules`, { method: 'POST', body: JSON.stringify(data) });
export const deleteAttendanceConditionalRule = (platformId, instanceId) => request(`/attendance/platforms/${platformId}/conditional-rules/${instanceId}`, { method: 'DELETE' });

export const getAttendanceDefaults = () => request('/attendance/defaults', { cache: 'no-store' });
export const updateAttendanceDefaults = (data) => request('/attendance/defaults', { method: 'PUT', body: JSON.stringify(data) });

// Qué itinerarios ve cada cuenta "attendance_user" (asignado por admin/attendance_admin).
export const getAttendanceUsers = () => request('/attendance/attendance-users', { cache: 'no-store' });
export const getAttendanceUserItineraryAccess = (userId) =>
  request(`/attendance/attendance-users/${userId}/itineraries`, { cache: 'no-store' });
export const setAttendanceUserItineraryAccess = (userId, itineraryIds) =>
  request(`/attendance/attendance-users/${userId}/itineraries`, { method: 'PUT', body: JSON.stringify({ itineraryIds }) });

export const getAttendanceImageProxyUrl = (courseId) => `${BASE}/attendance/image-proxy?courseId=${encodeURIComponent(courseId)}`;
