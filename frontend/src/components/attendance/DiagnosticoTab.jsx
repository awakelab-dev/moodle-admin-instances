// Diagnóstico de permisos del token de Moodle (asistencia o, en su
// defecto, el token normal de la plataforma) para este curso.
import { useState } from 'react';
import { CheckCircle2, PlayCircle, XCircle } from 'lucide-react';
import { getAttendanceDiagnostics } from '../../api';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';

export default function DiagnosticoTab({ course }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Llama a cada función de WS de asistencia contra Moodle y recoge ok/detail por función
  async function run() {
    setLoading(true);
    setError(null);
    try {
      const res = await getAttendanceDiagnostics(course.id);
      setResult(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="section-stack">
      <div className="asis-toolbar">
        <Button type="button" onClick={run} disabled={loading}>
          <PlayCircle size={14} /> {loading ? 'Probando…' : 'Probar conexión'}
        </Button>
        {result && <span className="panel-description">{result.summary}</span>}
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {result && (
        <div className="asis-group-rules-list">
          {Object.entries(result.results).map(([fnName, r]) => (
            <div key={fnName} className="asis-group-rule-row">
              <span>
                {r.ok ? <CheckCircle2 size={14} className="asis-icon-ok" /> : <XCircle size={14} className="asis-icon-fail" />}
                {' '}{fnName}
              </span>
              <span className="panel-description">{r.detail}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
