// Componente raíz de la app: maneja la sesión de autenticación (login,
// restauración de sesión guardada y expiración), el enrutado manual entre
// vistas (sin react-router, solo estado local `view`) y el sidebar con sus
// tres categorías colapsables.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ChevronDown, LayoutDashboard, HardDrive, Receipt, TrendingUp, Scale, Settings, GraduationCap, Users, Sun, Moon, Bell, PlayCircle, ShieldAlert, Wrench, Layers, UserCog, PanelLeftClose, PanelLeftOpen, CalendarCheck, FileSpreadsheet, Video, MonitorPlay } from 'lucide-react';
import {
  clearAuthSession,
  getCurrentUser,
  getStoredAuthSession,
  invalidateCache,
  loginUser,
  saveAuthSession,
} from './api';
import LoginPage from './components/LoginPage';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { version as appVersion } from '../package.json';

// Cada pantalla pesada (gráficos, tablas) se carga solo cuando se navega a
// ella, en vez de ir toda en el bundle inicial.
const Dashboard = lazy(() => import('./components/Dashboard'));
const CuotasAlmacenamientoPage = lazy(() => import('./components/CuotasAlmacenamientoPage'));
const CostosPorPlataformaPage = lazy(() => import('./components/CostosPorPlataformaPage'));
const HistoricoConsumosPage = lazy(() => import('./components/HistoricoConsumosPage'));
const MargenesPage = lazy(() => import('./components/MargenesPage'));
const ScormUsagePage = lazy(() => import('./components/ScormUsagePage'));
const InsightsPage = lazy(() => import('./components/InsightsPage'));
const CoursesStudentsPage = lazy(() => import('./components/CoursesStudentsPage'));
const ZoomAttendancePage = lazy(() => import('./components/ZoomAttendancePage'));
const NotificationsPage = lazy(() => import('./components/NotificationsPage'));
const ScormPage = lazy(() => import('./components/ScormPage'));
const SecurityPage = lazy(() => import('./components/SecurityPage'));
const ConfigPage = lazy(() => import('./components/ConfigPage'));
const UsersPage = lazy(() => import('./components/UsersPage'));
const PlansPage = lazy(() => import('./components/PlansPage'));
const AccountPage = lazy(() => import('./components/AccountPage'));
const ItinerariosCursosPage = lazy(() => import('./components/attendance/ItinerariosCursosPage'));
const ReportesAsistenciaPage = lazy(() => import('./components/attendance/ReportesAsistenciaPage'));
const CursoDetallePage = lazy(() => import('./components/attendance/CursoDetallePage'));
const GestionUsuariosAsistenciaPage = lazy(() => import('./components/attendance/GestionUsuariosAsistenciaPage'));
// Etiqueta visible del rol en la caja de sesión del sidebar.
const ROLE_LABELS = {
  admin: 'Acceso total',
  limited: 'Sin sincronización',
  config_viewer: 'Solo Storage',
  attendance_admin: 'Control Asistencia (admin)',
  attendance_user: 'Control Asistencia',
};

export default function App() {
  const initialSessionRef = useRef(getStoredAuthSession());
  const [session, setSession] = useState(initialSessionRef.current);
  const [authLoading, setAuthLoading] = useState(Boolean(initialSessionRef.current?.token));
  const [authNotice, setAuthNotice] = useState(null);
  const [view, setView] = useState('insights');
  const [selectedPlatform, setSelectedPlatform] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  // El sidebar se organiza en cuatro categorías (Storage, Moodle Insights,
  // Tools, Configuración), cada una con su propio ítem o grupo de ítems
  // debajo. Cada categoría se puede colapsar/expandir de forma
  // independiente, por eso hay un booleano de "expandido" separado por
  // categoría en vez de un único estado compartido: así el usuario puede
  // cerrar, por ejemplo, "Configuración" sin que eso afecte a "Storage" o
  // "Moodle Insights".
  const [storageNavExpanded, setStorageNavExpanded] = useState(true);
  const [insightsNavExpanded, setInsightsNavExpanded] = useState(true);
  const [toolsNavExpanded, setToolsNavExpanded] = useState(true);
  const [attendanceNavExpanded, setAttendanceNavExpanded] = useState(true);
  const [selectedAttendanceCourse, setSelectedAttendanceCourse] = useState(null);
  const [configNavExpanded, setConfigNavExpanded] = useState(true);
  // Menú lateral plegable: oculto deja todo el ancho al contenido. Se recuerda en este navegador.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('sidebarCollapsed') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('sidebarCollapsed', sidebarCollapsed ? '1' : '0');
    } catch {
      /* sin almacenamiento local: solo dura la sesión */
    }
  }, [sidebarCollapsed]);
  // Tema claro de toda la app (Dashboard, Cursos y Alumnos, Storage,
  // Configuración, Usuarios). Preferencia por navegador (no por
  // usuario/servidor): es una comodidad visual personal, no un dato que
  // haga falta compartir ni recuperar en otro dispositivo.
  const [lightTheme, setLightTheme] = useState(() => {
    try {
      return localStorage.getItem('moodle-insights-theme') === 'light';
    } catch {
      return false;
    }
  });
  // Checkbox de la cabecera "Solo plataformas administradas por Awakelab"
  // (marcado por defecto) — filtra las 4 vistas de Storage para mostrar solo
  // las plataformas con provider === 'Awakelab' (mismo campo que ya usa el
  // filtro de proveedor en ConfigPage), ocultando las de clientes con sus
  // propios administradores.
  const [awakelabOnly, setAwakelabOnly] = useState(true);

  const searchSubmitRef = useRef(null);
  const currentUser = session?.user || null;
  const currentUserRole = currentUser?.role || null;

  // La clase también se refleja en <html>, además de en `.app-shell` (ver
  // JSX más abajo): los desplegables de <Select> (Radix Portal) se
  // renderizan directamente en <body>, fuera del árbol de `.app-shell`, así
  // que sin esto se quedaban siempre en tema oscuro pese a activar el claro.
  // Solo se aplica con sesión iniciada: el login mantiene siempre su fondo y
  // logo de marca oscuros (el logo usa texto casi blanco, pensado para
  // fondo oscuro — se leería mal sobre una tarjeta de login clara).
  useEffect(() => {
    document.documentElement.classList.toggle('theme-light', lightTheme && Boolean(currentUser));
  }, [lightTheme, currentUser]);

  useEffect(() => {
    const existingToken = initialSessionRef.current?.token;

    if (!existingToken) {
      setAuthLoading(false);
      return;
    }

    let cancelled = false;

    getCurrentUser()
      .then((user) => {
        if (cancelled) return;

        const nextSession = {
          token: existingToken,
          user,
        };

        saveAuthSession(nextSession);
        setSession(nextSession);
      })
      .catch(() => {
        if (cancelled) return;
        clearAuthSession();
        setSession(null);
        setAuthNotice('Tu sesión expiró. Inicia sesión nuevamente.');
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function handleSessionExpired() {
      clearAuthSession();
      setSession(null);
      setSelectedPlatform(null);
      setView('insights');
      setSearchTerm('');
      setAuthNotice('Tu sesión expiró. Inicia sesión nuevamente.');
    }

    window.addEventListener('auth:expired', handleSessionExpired);
    return () => window.removeEventListener('auth:expired', handleSessionExpired);
  }, []);

  async function handleLogin(credentials) {
    const nextSession = await loginUser(credentials);

    // Por si la sesión anterior expiró sola (sin pasar por handleLogout) y
    // se inicia sesión con un usuario distinto en la misma pestaña: fuerza
    // a pedir todo de nuevo en vez de arrastrar caché del usuario anterior.
    invalidateCache();
    setSession(nextSession);
    setAuthNotice(null);
    setSelectedPlatform(null);
    setView('insights');
    setSearchTerm('');
  }

  function handleLogout() {
    clearAuthSession();
    // getPlatforms() (y cualquier otro endpoint cacheado) guarda su
    // respuesta en memoria con una clave global, no por usuario — sin
    // esto, si se inicia sesión con otro usuario en la misma pestaña sin
    // recargar la página, podría quedar servida la lista de plataformas
    // (u otros datos) del usuario anterior hasta que expire el caché.
    invalidateCache();
    setSession(null);
    setAuthNotice(null);
    setSelectedPlatform(null);
    setView('insights');
    setSearchTerm('');
  }

  const isAdmin = currentUserRole === 'admin';
  // config_viewer (p. ej. Antonio Alonso) es un rol de solo lectura pensado
  // para una única sección — ve el grupo "Storage" (las 4 vistas de
  // Cuotas/Costos/Histórico/Márgenes + detail/account) y nada más: ni Moodle
  // Insights, ni Tools, ni Configuración/Usuarios/Planes (Planes se movió al
  // grupo Storage, pero sus endpoints siguen siendo admin-only, así que no
  // se le da acceso a esa vista — daría una pantalla rota).
  const isConfigViewer = currentUserRole === 'config_viewer';
  // attendance_admin/attendance_user (2026-12-18, encargo de Leonardo) son,
  // igual que config_viewer, roles exclusivos de una única sección: ven SOLO
  // Control Asistencia, nada más de Moodle Insights. attendance_admin puede
  // todo lo que hoy hace "admin" dentro del módulo (crear/editar itinerarios
  // y cursos); attendance_user solo ve lo asignado y genera informes — esa
  // restricción fina vive en el backend (AttendanceAccessService), aquí solo
  // se oculta lo que no debería ni intentar abrir (crear/editar/reordenar).
  const isAttendanceAdmin = currentUserRole === 'attendance_admin';
  const isAttendanceUser = currentUserRole === 'attendance_user';
  const isAttendanceOnly = isAttendanceAdmin || isAttendanceUser;
  const STORAGE_SECTION_VIEWS = [
    'cuotas-almacenamiento',
    'costos-plataforma',
    'historico-consumos',
    'margenes',
    'scorm-usage',
  ];
  const ATTENDANCE_VIEWS = new Set([
    'asistencia-cursos',
    'asistencia-curso-detalle',
    'asistencia-reportes',
    'asistencia-usuarios',
    'account',
  ]);
  // Storage/Configuración/Usuarios son exclusivos de superadmin — si un
  // usuario "limited" tuviera alguna de estas vistas en su estado (p. ej.
  // quedó guardada de una sesión anterior con otro rol), se le manda al
  // Dashboard en vez de dejarle ver una pantalla a la que no debería llegar.
  const ADMIN_ONLY_VIEWS = new Set([...STORAGE_SECTION_VIEWS, 'detail', 'config', 'users', 'plans', 'notifications']);
  const CONFIG_VIEWER_VIEWS = new Set([...STORAGE_SECTION_VIEWS, 'detail', 'account']);
  let resolvedView = view === 'detail' && !selectedPlatform ? 'cuotas-almacenamiento' : view;
  if (isAttendanceOnly) {
    if (!ATTENDANCE_VIEWS.has(resolvedView)) resolvedView = 'asistencia-cursos';
  } else if (isConfigViewer) {
    if (!CONFIG_VIEWER_VIEWS.has(resolvedView)) resolvedView = 'cuotas-almacenamiento';
  } else if (!isAdmin && ADMIN_ONLY_VIEWS.has(resolvedView)) {
    resolvedView = 'insights';
  }
  const isStorageSectionView = STORAGE_SECTION_VIEWS.includes(resolvedView);

  // Alterna tema claro/oscuro y lo recuerda en localStorage (si está disponible).
  function toggleTheme() {
    setLightTheme((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('moodle-insights-theme', next ? 'light' : 'dark');
      } catch {
        // localStorage no disponible: el toggle sigue funcionando en esta sesión, solo no se recuerda la próxima vez
      }
      return next;
    });
  }

  // Abre el Dashboard de detalle de una plataforma concreta.
  function openPlatformDetail(platform) {
    setSelectedPlatform(platform);
    setView('detail');
  }


  // Botón "Buscar" de la topbar: si no se está en una vista de Storage, navega
  // a Cuotas de Almacenamiento antes de ejecutar la búsqueda ya tecleada.
  function handleSearchClick() {
    if (!isStorageSectionView) {
      setView('cuotas-almacenamiento');
    }
    searchSubmitRef.current?.();
  }

  // Registro de todas las vistas posibles (clave de `view`/`resolvedView` ->
  // JSX de la página); `views[resolvedView]` decide qué se renderiza en <main>.
  const views = {
    insights: <InsightsPage lightTheme={lightTheme} />,
    detail: (
      <Dashboard
        key={selectedPlatform?.id || 'detail-view'}
        selectedPlatform={selectedPlatform}
        lightTheme={lightTheme}
        userRole={currentUserRole}
        onBackToStorage={() => setView('cuotas-almacenamiento')}
      />
    ),
    'cuotas-almacenamiento': (
      <CuotasAlmacenamientoPage
        onSelectPlatform={openPlatformDetail}
        onNavigateToConfig={() => setView('config')}
        searchTerm={searchTerm}
        onSearchTermChange={setSearchTerm}
        searchSubmitRef={searchSubmitRef}
        lightTheme={lightTheme}
        userRole={currentUserRole}
        awakelabOnly={awakelabOnly}
      />
    ),
    'costos-plataforma': (
      <CostosPorPlataformaPage
        onSelectPlatform={openPlatformDetail}
        onNavigateToConfig={() => setView('config')}
        searchTerm={searchTerm}
        onSearchTermChange={setSearchTerm}
        searchSubmitRef={searchSubmitRef}
        lightTheme={lightTheme}
        userRole={currentUserRole}
        awakelabOnly={awakelabOnly}
      />
    ),
    'historico-consumos': (
      <HistoricoConsumosPage
        onSelectPlatform={openPlatformDetail}
        onNavigateToConfig={() => setView('config')}
        searchTerm={searchTerm}
        onSearchTermChange={setSearchTerm}
        searchSubmitRef={searchSubmitRef}
        lightTheme={lightTheme}
        userRole={currentUserRole}
        awakelabOnly={awakelabOnly}
      />
    ),
    margenes: (
      <MargenesPage
        onSelectPlatform={openPlatformDetail}
        onNavigateToConfig={() => setView('config')}
        searchTerm={searchTerm}
        onSearchTermChange={setSearchTerm}
        searchSubmitRef={searchSubmitRef}
        lightTheme={lightTheme}
        userRole={currentUserRole}
        awakelabOnly={awakelabOnly}
      />
    ),
    'scorm-usage': <ScormUsagePage awakelabOnly={awakelabOnly} />,
    'courses-students': <CoursesStudentsPage />,
    'zoom-attendance': <ZoomAttendancePage userRole={currentUserRole} />,
    'asistencia-cursos': (
      <ItinerariosCursosPage
        userRole={currentUserRole}
        onOpenCourse={(course) => {
          setSelectedAttendanceCourse(course);
          setView('asistencia-curso-detalle');
        }}
      />
    ),
    'asistencia-curso-detalle': (
      <CursoDetallePage
        course={selectedAttendanceCourse}
        userRole={currentUserRole}
        onBack={() => setView('asistencia-cursos')}
      />
    ),
    'asistencia-reportes': <ReportesAsistenciaPage initialCourse={selectedAttendanceCourse} />,
    'asistencia-usuarios': <GestionUsuariosAsistenciaPage />,
    notifications: <NotificationsPage />,
    scorm: <ScormPage />,
    security: <SecurityPage />,
    config: <ConfigPage />,
    users: <UsersPage />,
    plans: <PlansPage />,
    account: <AccountPage currentUser={currentUser} />,
  };

  if (authLoading) {
    return (
      <div className="login-screen">
        <div className="login-shell">
          <div className="login-card login-card-loading">
            <span className="spinner login-spinner" />
            <p className="login-loading-text">Validando sesión…</p>
          </div>
        </div>
        <div className="login-powered-by">
          <img src="/login/logo-powered-by.svg" alt="Powered by Awakelab" />
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginPage onLogin={handleLogin} notice={authNotice} />;
  }

  return (
    <div className={`app-shell ${lightTheme ? 'theme-light' : ''} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className="sidebar" hidden={sidebarCollapsed}>
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="brand-copy">
            <p className="brand-kicker">AWK PLATFORMS MANAGER</p>
            <h1 className="logo">AWK Platforms Manager</h1>
          </div>
          <button
            type="button"
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed(true)}
            title="Ocultar menú"
            aria-label="Ocultar menú"
          >
            <PanelLeftClose size={18} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Secciones principales">
          {!isAttendanceOnly && (isAdmin || isConfigViewer) && (
            <>
              <button
                type="button"
                className="sidebar-nav-category"
                onClick={() => setStorageNavExpanded((prev) => !prev)}
                aria-expanded={storageNavExpanded}
              >
                <span>Storage</span>
                <ChevronDown
                  size={16}
                  className={`sidebar-nav-chevron ${storageNavExpanded ? '' : 'is-collapsed'}`}
                />
              </button>

              {storageNavExpanded && (
                <div className="sidebar-nav-group">
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'cuotas-almacenamiento' ? 'active' : ''}`}
                    onClick={() => setView('cuotas-almacenamiento')}
                  >
                    <HardDrive size={16} />
                    Cuotas de Almacenamiento
                  </button>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'costos-plataforma' ? 'active' : ''}`}
                    onClick={() => setView('costos-plataforma')}
                  >
                    <Receipt size={16} />
                    Costos por plataforma
                  </button>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'historico-consumos' ? 'active' : ''}`}
                    onClick={() => setView('historico-consumos')}
                  >
                    <TrendingUp size={16} />
                    Histórico global de consumos
                  </button>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'margenes' ? 'active' : ''}`}
                    onClick={() => setView('margenes')}
                  >
                    <Scale size={16} />
                    Márgenes de ganancia y pérdida
                  </button>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'scorm-usage' ? 'active' : ''}`}
                    onClick={() => setView('scorm-usage')}
                  >
                    <MonitorPlay size={16} />
                    Informe de uso SCORM
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      className={`sidebar-nav-item ${resolvedView === 'plans' ? 'active' : ''}`}
                      onClick={() => setView('plans')}
                    >
                      <Layers size={16} />
                      Planes
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {!isConfigViewer && !isAttendanceOnly && (
          <button
            type="button"
            className="sidebar-nav-category"
            onClick={() => setInsightsNavExpanded((prev) => !prev)}
            aria-expanded={insightsNavExpanded}
          >
            <span>Moodle Insights</span>
            <ChevronDown
              size={16}
              className={`sidebar-nav-chevron ${insightsNavExpanded ? '' : 'is-collapsed'}`}
            />
          </button>
          )}

          {!isConfigViewer && !isAttendanceOnly && insightsNavExpanded && (
            <div className="sidebar-nav-group">
              <button
                type="button"
                className={`sidebar-nav-item ${resolvedView === 'insights' ? 'active' : ''}`}
                onClick={() => setView('insights')}
              >
                <LayoutDashboard size={16} />
                Dashboard
              </button>
              <button
                type="button"
                className={`sidebar-nav-item ${resolvedView === 'courses-students' ? 'active' : ''}`}
                onClick={() => setView('courses-students')}
              >
                <GraduationCap size={16} />
                Cursos y Alumnos
              </button>
              <button
                type="button"
                className={`sidebar-nav-item ${resolvedView === 'zoom-attendance' ? 'active' : ''}`}
                onClick={() => setView('zoom-attendance')}
              >
                <Video size={16} />
                Asistencia Zoom
              </button>
              {isAdmin && (
                <button
                  type="button"
                  className={`sidebar-nav-item ${resolvedView === 'notifications' ? 'active' : ''}`}
                  onClick={() => setView('notifications')}
                >
                  <Bell size={16} />
                  Gestión de Notificaciones
                </button>
              )}
            </div>
          )}

          {/* Control Asistencia: visible para todos salvo config_viewer (incluye admin, limited y los dos roles exclusivos de asistencia) */}
          {!isConfigViewer && (
            <>
              <button
                type="button"
                className="sidebar-nav-category"
                onClick={() => setAttendanceNavExpanded((prev) => !prev)}
                aria-expanded={attendanceNavExpanded}
              >
                <span>Control Asistencia</span>
                <ChevronDown
                  size={16}
                  className={`sidebar-nav-chevron ${attendanceNavExpanded ? '' : 'is-collapsed'}`}
                />
              </button>

              {attendanceNavExpanded && (
                <div className="sidebar-nav-group">
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'asistencia-cursos' || resolvedView === 'asistencia-curso-detalle' ? 'active' : ''}`}
                    onClick={() => setView('asistencia-cursos')}
                  >
                    <CalendarCheck size={16} />
                    Itinerarios y Cursos
                  </button>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'asistencia-reportes' ? 'active' : ''}`}
                    onClick={() => setView('asistencia-reportes')}
                  >
                    <FileSpreadsheet size={16} />
                    Informes
                  </button>
                  {(isAdmin || isAttendanceAdmin) && (
                    <button
                      type="button"
                      className={`sidebar-nav-item ${resolvedView === 'asistencia-usuarios' ? 'active' : ''}`}
                      onClick={() => setView('asistencia-usuarios')}
                    >
                      <Users size={16} />
                      Gestión de usuarios
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {/* Tools (SCORM, Seguridad): exclusivo de superadmin */}
          {isAdmin && !isAttendanceOnly && (
            <>
              <button
                type="button"
                className="sidebar-nav-category"
                onClick={() => setToolsNavExpanded((prev) => !prev)}
                aria-expanded={toolsNavExpanded}
              >
                <span>Tools</span>
                <ChevronDown
                  size={16}
                  className={`sidebar-nav-chevron ${toolsNavExpanded ? '' : 'is-collapsed'}`}
                />
              </button>

              {toolsNavExpanded && (
                <div className="sidebar-nav-group">
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'scorm' ? 'active' : ''}`}
                    onClick={() => setView('scorm')}
                  >
                    <PlayCircle size={16} />
                    SCORM
                  </button>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'security' ? 'active' : ''}`}
                    onClick={() => setView('security')}
                  >
                    <ShieldAlert size={16} />
                    Seguridad
                  </button>
                </div>
              )}
            </>
          )}

          {/* Configuración (Plataformas, Usuarios): exclusivo de superadmin */}
          {isAdmin && (
            <>
              <button
                type="button"
                className="sidebar-nav-category"
                onClick={() => setConfigNavExpanded((prev) => !prev)}
                aria-expanded={configNavExpanded}
              >
                <span>Configuración</span>
                <ChevronDown
                  size={16}
                  className={`sidebar-nav-chevron ${configNavExpanded ? '' : 'is-collapsed'}`}
                />
              </button>

              {configNavExpanded && (
                <div className="sidebar-nav-group">
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'config' ? 'active' : ''}`}
                    onClick={() => setView('config')}
                  >
                    <Settings size={16} />
                    Plataformas
                  </button>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${resolvedView === 'users' ? 'active' : ''}`}
                    onClick={() => setView('users')}
                  >
                    <Users size={16} />
                    Usuarios
                  </button>
                </div>
              )}
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="session-box">
            <div className="session-copy">
              <span className="session-name">
                {currentUser.displayName || currentUser.username}
              </span>
              <span className="session-role">
                {ROLE_LABELS[currentUser.role] || currentUser.role}
              </span>
            </div>
            <div className="session-actions">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setView('account')}
                title="Cambiar mi contraseña"
              >
                <UserCog size={14} />
                Mi cuenta
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={handleLogout}>
                Cerrar sesión
              </Button>
            </div>
          </div>
          <span className="sidebar-version">v{appVersion}</span>
        </div>
      </aside>

      <div className="app-content">
        <div className="content-topbar">
          {sidebarCollapsed && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="content-topbar-menu"
              onClick={() => setSidebarCollapsed(false)}
              title="Mostrar menú"
            >
              <PanelLeftOpen size={16} />
              Menú
            </Button>
          )}
          {isStorageSectionView && (
            <>
              <label className="awakelab-filter-toggle">
                <input
                  type="checkbox"
                  checked={awakelabOnly}
                  onChange={(e) => setAwakelabOnly(e.target.checked)}
                />
                Solo plataformas administradas por Awakelab
              </label>
              <div className="nav-search-wrapper">
                <svg
                  className="nav-search-icon"
                  xmlns="http://www.w3.org/2000/svg"
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <Input
                  type="text"
                  className="nav-search-input pl-8"
                  placeholder="Buscar empresa"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
              <Button type="button" onClick={handleSearchClick}>
                Buscar
              </Button>
            </>
          )}
          <button
            type="button"
            className="theme-toggle-btn"
            onClick={toggleTheme}
            aria-pressed={lightTheme}
            title={lightTheme ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro'}
          >
            {lightTheme ? <Moon size={15} /> : <Sun size={15} />}
            {lightTheme ? 'Tema oscuro' : 'Tema claro'}
          </button>
        </div>

        <main className="main">
          <Suspense fallback={<p className="empty">Cargando…</p>}>
            {views[resolvedView]}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
