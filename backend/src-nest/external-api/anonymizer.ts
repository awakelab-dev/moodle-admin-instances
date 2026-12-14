import { createHmac } from 'crypto';

/**
 * Seudonimización de la API para sistemas (ISO 27001: sin datos reales en QA).
 *
 * Un cliente con `anonymize = true` recibe exactamente la misma forma y los
 * mismos ids de Moodle, pero cada dato personal sustituido por uno ficticio:
 *
 * - **Determinista:** el mismo valor real da siempre el mismo ficticio (HMAC-
 *   SHA256 con `EXTERNAL_API_ANONYMIZATION_SECRET`), así que los cruces entre
 *   recursos siguen funcionando (el correo de un alumno en Zoom y en su
 *   matrícula salen iguales) y una lectura incremental no "cambia" datos que
 *   no cambiaron.
 * - **Irreversible sin el secreto:** el secreto vive solo en el servidor de
 *   Insights. Otro sistema que tenga que seudonimizar sus propios datos de la
 *   misma forma (p. ej. ÁTICA con lo que le llega de Salesforce) necesita este
 *   mismo algoritmo y el mismo secreto: ver docs/external-api.md.
 * - **Normalización antes del HMAC:** se recorta y se pasa a minúsculas (y sin
 *   tildes en los nombres), para que "Ana.Perez@x.com " y "ana.perez@x.com"
 *   den el mismo resultado.
 *
 * Tipos (los mismos que usa ÁTICA en `@personal`): `identifier` (nombre,
 * apellidos, usuario, idnumber), `contact` (correo, IP) y `sensitive` (texto
 * libre que puede contener cualquier cosa → se vacía).
 */

const FIRST_NAMES = [
  'Lucía', 'Hugo', 'Martina', 'Martín', 'Sofía', 'Lucas', 'María', 'Mateo', 'Julia', 'Leo',
  'Paula', 'Daniel', 'Valeria', 'Alejandro', 'Emma', 'Pablo', 'Daniela', 'Manuel', 'Alba', 'Álvaro',
  'Carla', 'Adrián', 'Sara', 'Mario', 'Noa', 'David', 'Carmen', 'Diego', 'Vega', 'Javier',
  'Claudia', 'Marcos', 'Irene', 'Bruno', 'Elena', 'Sergio', 'Lola', 'Iker', 'Ainhoa', 'Jorge',
  'Andrea', 'Gonzalo', 'Laura', 'Rubén', 'Marta', 'Nicolás', 'Olivia', 'Raúl', 'Inés', 'Iván',
];
const LAST_NAMES = [
  'García', 'Rodríguez', 'González', 'Fernández', 'López', 'Martínez', 'Sánchez', 'Pérez', 'Gómez', 'Martín',
  'Jiménez', 'Hernández', 'Ruiz', 'Díaz', 'Moreno', 'Muñoz', 'Álvarez', 'Romero', 'Gutiérrez', 'Alonso',
  'Navarro', 'Torres', 'Domínguez', 'Ramos', 'Vázquez', 'Ramírez', 'Gil', 'Serrano', 'Morales', 'Molina',
  'Blanco', 'Suárez', 'Castro', 'Ortega', 'Delgado', 'Ortiz', 'Marín', 'Rubio', 'Núñez', 'Medina',
  'Sanz', 'Castillo', 'Iglesias', 'Cortés', 'Garrido', 'Santos', 'Guerrero', 'Lozano', 'Cano', 'Prieto',
];
const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';
/** Dominio reservado (RFC 2606): un correo ficticio nunca llega a nadie. */
const FAKE_EMAIL_DOMAIN = 'example.com';

const stripAccents = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '');
const normalize = (v: string) => stripAccents(v.trim().toLowerCase()).replace(/\s+/g, ' ');

export class Anonymizer {
  constructor(private readonly secret: string) {
    if (!secret || secret.length < 32) {
      // Falla cerrado: sin secreto no se sirve nada a un cliente anonimizado.
      throw new Error('EXTERNAL_API_ANONYMIZATION_SECRET falta o es demasiado corto (mín. 32 caracteres).');
    }
  }

  /** HMAC del valor normalizado, separado por tipo (el mismo texto como nombre y como correo da cosas distintas). */
  private digest(kind: string, value: string): Buffer {
    return createHmac('sha256', this.secret).update(`${kind}\u0000${normalize(value)}`).digest();
  }

  private hex(kind: string, value: string, length: number): string {
    return this.digest(kind, value).toString('hex').slice(0, length);
  }

  private pick<T>(list: readonly T[], kind: string, value: string): T {
    return list[this.digest(kind, value).readUInt32BE(0) % list.length];
  }

  /** Nombre de pila. */
  firstName(value: string | null | undefined): string {
    if (!value) return value ?? '';
    return this.pick(FIRST_NAMES, 'first', value);
  }

  /** Apellidos (dos, como en España). */
  lastName(value: string | null | undefined): string {
    if (!value) return value ?? '';
    return `${this.pick(LAST_NAMES, 'last1', value)} ${this.pick(LAST_NAMES, 'last2', value)}`;
  }

  /** Nombre completo en una cadena (p. ej. el nombre que se puso en Zoom). */
  fullName(value: string | null | undefined): string {
    if (!value) return value ?? '';
    return `${this.pick(FIRST_NAMES, 'full-first', value)} ${this.pick(LAST_NAMES, 'full-last', value)}`;
  }

  /** Correo: único por correo real y en un dominio reservado. */
  email(value: string | null | undefined): string {
    if (!value) return value ?? '';
    return `anon.${this.hex('email', value, 16)}@${FAKE_EMAIL_DOMAIN}`;
  }

  /** Nombre de usuario de Moodle. */
  username(value: string | null | undefined): string {
    if (!value) return value ?? '';
    return `u${this.hex('username', value, 12)}`;
  }

  /**
   * idnumber de un usuario: si tiene forma de DNI/NIE, otro DNI ficticio con
   * su letra de control correcta (así pasa las validaciones de formato); si
   * no, un código opaco.
   */
  userIdnumber(value: string | null | undefined): string {
    if (!value) return value ?? '';
    const trimmed = value.trim();
    if (/^[0-9XYZxyz][0-9]{7}[A-Za-z]$/.test(trimmed)) {
      const n = this.digest('dni', trimmed).readUInt32BE(0) % 100_000_000;
      return `${String(n).padStart(8, '0')}${DNI_LETTERS[n % 23]}`;
    }
    return `ID${this.hex('idnumber', trimmed, 12).toUpperCase()}`;
  }

  /** Id de usuario de Zoom (opaco, pero identifica a la persona en Zoom). */
  opaqueId(value: string | null | undefined): string {
    if (!value) return value ?? '';
    return this.hex('opaque', value, 24);
  }

  /** IPv4/IPv6 → una IPv4 privada (10.x.y.z). */
  ip(value: string | null | undefined): string {
    if (!value) return value ?? '';
    const d = this.digest('ip', value);
    return `10.${d[0]}.${d[1]}.${d[2]}`;
  }

  /** Texto libre (comentarios de una nota...): puede contener cualquier dato, así que se vacía. */
  freeText(value: string | null | undefined): string {
    if (!value) return value ?? '';
    return '[anonimizado]';
  }
}

/** Anonimizador del proceso, o un error si el secreto no está configurado. */
let cached: Anonymizer | null = null;
export function anonymizerFromEnv(): Anonymizer {
  if (!cached) cached = new Anonymizer(process.env.EXTERNAL_API_ANONYMIZATION_SECRET ?? '');
  return cached;
}
