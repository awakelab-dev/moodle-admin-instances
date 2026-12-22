import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import type { ApiClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Claves de la API para sistemas. Formato: `mik_<prefijo>_<secreto>`.
 * - prefijo: 10 caracteres hex, público; sirve para encontrar el cliente.
 * - secreto: 32 bytes aleatorios en base64url. Como es aleatorio de 256 bits
 *   basta con guardar su SHA-256 (bcrypt solo aporta con contraseñas que
 *   eligen personas) y comprobarlo es barato en cada página que se pide.
 */
const KEY_PATTERN = /^mik_([0-9a-f]{10})_([A-Za-z0-9_-]{43})$/;

/** Recursos de la API (scopes). '*' = todos. */
// (La lista de plataformas no tiene scope: la puede leer cualquier clave válida.)
export const API_SCOPES = [
  'courses',
  'enrollments',
  'activity-completions',
  'daily-activity',
  'zoom-sessions',
  'zoom-participants',
  'attendance-itineraries',
  'attendance-courses',
  'attendance-results',
  'users-lookup',
  'site-status',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** lastUsedAt se escribe como mucho una vez cada 5 minutos (una lectura son cientos de páginas). */
const LAST_USED_RESOLUTION_MS = 5 * 60_000;

@Injectable()
export class ApiClientsService {
  constructor(private prisma: PrismaService) {}

  /** Crea un cliente y devuelve su clave (la única vez que se ve). */
  async create(input: { name: string; scopes: string[]; platformIds?: string[]; anonymize: boolean }) {
    const scopes = input.scopes.length ? input.scopes : ['*'];
    const unknown = scopes.filter((s) => s !== '*' && !API_SCOPES.includes(s as ApiScope));
    if (unknown.length) throw new Error(`Scopes desconocidos: ${unknown.join(', ')}`);
    const prefix = randomBytes(5).toString('hex');
    const secret = randomBytes(32).toString('base64url');
    const client = await this.prisma.apiClient.create({
      data: {
        name: input.name.trim(),
        keyPrefix: prefix,
        keyHash: sha256(secret).toString('hex'),
        scopes,
        platformIds: input.platformIds ?? [],
        anonymize: input.anonymize,
      },
    });
    return { client, apiKey: `mik_${prefix}_${secret}` };
  }

  /** Cliente de una clave válida y no revocada, o null. */
  async verify(apiKey: string): Promise<ApiClient | null> {
    const match = KEY_PATTERN.exec(apiKey);
    if (!match) return null;
    const [, prefix, secret] = match;
    const client = await this.prisma.apiClient.findUnique({ where: { keyPrefix: prefix } });
    if (!client || client.revokedAt) return null;
    const expected = Buffer.from(client.keyHash, 'hex');
    const actual = sha256(secret);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

    const now = Date.now();
    if (!client.lastUsedAt || now - client.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
      await this.prisma.apiClient
        .update({ where: { id: client.id }, data: { lastUsedAt: new Date(now) } })
        .catch(() => undefined);
    }
    return client;
  }

  list() {
    return this.prisma.apiClient.findMany({ orderBy: { createdAt: 'asc' } });
  }

  revoke(name: string) {
    return this.prisma.apiClient.update({ where: { name }, data: { revokedAt: new Date() } });
  }
}

/** ¿Puede este cliente leer este recurso? */
export function clientHasScope(client: Pick<ApiClient, 'scopes'>, scope: ApiScope): boolean {
  return client.scopes.includes('*') || client.scopes.includes(scope);
}
