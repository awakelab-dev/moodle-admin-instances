import { Info } from 'lucide-react';

// Icono "i" pequeño con tooltip nativo (atributo title del navegador) para
// explicar de dónde sale una cifra/columna sin ocupar espacio permanente en
// la UI — reemplaza al párrafo largo de metodología que antes iba debajo del
// título de cada tabla/gráfico en Storage.
export function InfoHint({ text }) {
  return (
    <span
      title={text}
      style={{
        display: 'inline-flex',
        marginLeft: '0.3rem',
        verticalAlign: 'middle',
        cursor: 'help',
        opacity: 0.65,
      }}
    >
      <Info size={13} />
    </span>
  );
}
