import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import mysql, { Pool } from 'mysql2/promise';

const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 500;

// Nombre de esquema de Moodle en Aurora: solo caracteres seguros para
// usarlo como identificador entre comillas invertidas.
const SAFE_SCHEMA_NAME = /^[A-Za-z0-9_$-]{1,64}$/;

/**
 * Conexión compartida al reader de solo lectura de Aurora (guía de Leonardo,
 * 14 dic 2026). Un único pool para toda la app (5 conexiones; el usuario
 * moodle-insights admite 20), SSL obligatorio y reintentos con backoff
 * porque la réplica puede reiniciarse o cambiar de rol.
 * Solo es alcanzable desde la red de Lightsail de producción: en local da
 * timeout o faltan las variables, y no es un fallo.
 */
@Injectable()
export class AuroraReaderService implements OnModuleDestroy {
  private readonly logger = new Logger(AuroraReaderService.name);
  private pool: Pool | null = null;

  // true si están las variables de conexión (no garantiza que sea alcanzable).
  isConfigured(): boolean {
    return Boolean(process.env.INSIGHTS_DB_HOST && process.env.INSIGHTS_DB_USER && process.env.INSIGHTS_DB_PASSWORD);
  }

  // Valida el nombre de esquema y lo devuelve entre comillas invertidas.
  quoteSchema(name: string): string {
    if (!SAFE_SCHEMA_NAME.test(name)) {
      throw new Error(`Nombre de base de datos Aurora no válido: "${name}".`);
    }
    return `\`${name}\``;
  }

  private getPool(): Pool {
    if (!this.pool) {
      if (!this.isConfigured()) {
        throw new Error(
          'Faltan las variables INSIGHTS_DB_HOST/INSIGHTS_DB_USER/INSIGHTS_DB_PASSWORD — ver /etc/moodle-insights/db.env en producción.',
        );
      }
      this.pool = mysql.createPool({
        host: process.env.INSIGHTS_DB_HOST,
        port: Number(process.env.INSIGHTS_DB_PORT || 3306),
        user: process.env.INSIGHTS_DB_USER,
        password: process.env.INSIGHTS_DB_PASSWORD,
        charset: 'utf8mb4',
        ssl: { rejectUnauthorized: true },
        connectTimeout: 8000,
        connectionLimit: 5,
      });
    }
    return this.pool;
  }

  // Ejecuta una consulta de solo lectura con reintentos y devuelve las filas.
  async query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    const pool = this.getPool();
    let lastErr: any;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const [rows] = await pool.query(sql, params);
        return rows as T[];
      } catch (err) {
        lastErr = err;
        this.logger.warn(`Intento ${attempt}/${MAX_RETRIES} falló: ${(err as Error).message}`);
        if (attempt < MAX_RETRIES) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_DELAY_MS * 2 ** (attempt - 1)));
        }
      }
    }
    throw lastErr;
  }

  async onModuleDestroy() {
    await this.pool?.end().catch(() => undefined);
  }
}
