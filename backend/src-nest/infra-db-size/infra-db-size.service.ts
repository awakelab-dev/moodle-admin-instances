import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import mysql, { Pool } from 'mysql2/promise';
import { PrismaService } from '../prisma/prisma.service';

const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 500;

/**
 * Tamaño REAL de la base de datos de cada Moodle, leído directamente del
 * reader de solo lectura de Aurora que preparó Leonardo (ver su guía del
 * 14 dic 2026) — reemplaza al GB de base de datos de prueba (Platform.
 * estimatedDbGb) en Márgenes de ganancia y pérdida en cuanto existe.
 *
 * Reglas de esa guía que este servicio respeta:
 * - Solo lectura (SELECT sobre information_schema, nunca sobre tablas de
 *   datos de alumnos) y solo bajo demanda (nunca automático/nocturno).
 * - Pool pequeño (5 conexiones máx., el usuario solo permite 20 en total).
 * - SSL obligatorio, sin él Aurora rechaza la conexión.
 * - Reintenta con backoff creciente en vez de colgarse: la réplica puede
 *   convertirse en writer temporalmente o reiniciarse si falla el writer.
 * - Solo es alcanzable desde la red de Lightsail donde corre Insights en
 *   producción (172.26.x.x) — desde cualquier otro sitio (incluido un
 *   entorno de desarrollo local) la conexión da timeout, no es un bug.
 */
@Injectable()
export class InfraDbSizeService {
  private readonly logger = new Logger(InfraDbSizeService.name);
  private pool: Pool | null = null;

  constructor(private prisma: PrismaService) {}

  private getPool(): Pool {
    if (!this.pool) {
      const host = process.env.INSIGHTS_DB_HOST;
      const port = Number(process.env.INSIGHTS_DB_PORT || 3306);
      const user = process.env.INSIGHTS_DB_USER;
      const password = process.env.INSIGHTS_DB_PASSWORD;
      if (!host || !user || !password) {
        throw new Error(
          'Faltan las variables INSIGHTS_DB_HOST/INSIGHTS_DB_USER/INSIGHTS_DB_PASSWORD — ver /etc/moodle-insights/db.env en producción.',
        );
      }
      this.pool = mysql.createPool({
        host,
        port,
        user,
        password,
        charset: 'utf8mb4',
        ssl: { rejectUnauthorized: true },
        connectTimeout: 8000,
        connectionLimit: 5,
      });
    }
    return this.pool;
  }

  private async withRetries<T>(fn: () => Promise<T>): Promise<T> {
    let lastErr: any;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        return await fn();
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

  // Suma data_length + index_length de todas las tablas del esquema — es
  // una consulta a information_schema (metadatos), no escanea las tablas
  // reales de alumnos, así que es segura incluso sin filtrar por fecha/curso.
  private async queryDatabaseSizeBytes(databaseName: string): Promise<number> {
    const pool = this.getPool();
    return this.withRetries(async () => {
      const [rows] = await pool.query<any[]>(
        'SELECT SUM(data_length + index_length) AS bytes FROM information_schema.tables WHERE table_schema = ?',
        [databaseName],
      );
      const bytes = Number(rows?.[0]?.bytes || 0);
      return bytes;
    });
  }

  async syncPlatformDbSize(platformId: string) {
    const platform = await this.prisma.platform.findUnique({ where: { id: platformId } });
    if (!platform) throw new NotFoundException('Plataforma no encontrada.');
    if (!platform.auroraDatabaseName) {
      throw new BadRequestException(
        'Esta plataforma no tiene configurado el nombre de su base de datos en Aurora (campo "Base de datos Aurora" en Configuración → Plataformas).',
      );
    }

    // Se valida aquí, fuera de withRetries: un fallo de configuración no es
    // transitorio (reintentarlo no lo arregla) y solo pasaría en local, nunca
    // en AWK-Dev (producción ya tiene /etc/moodle-insights/db.env cargado).
    if (!process.env.INSIGHTS_DB_HOST || !process.env.INSIGHTS_DB_USER || !process.env.INSIGHTS_DB_PASSWORD) {
      throw new BadRequestException(
        'Faltan las variables INSIGHTS_DB_HOST/INSIGHTS_DB_USER/INSIGHTS_DB_PASSWORD — ver /etc/moodle-insights/db.env en producción. Esta función solo es alcanzable desde la red de Lightsail donde corre Insights en producción, no desde un entorno local.',
      );
    }

    let bytes: number;
    try {
      bytes = await this.queryDatabaseSizeBytes(platform.auroraDatabaseName);
    } catch (err) {
      throw new BadRequestException(
        `No se pudo leer el tamaño real de la BD en Aurora: ${(err as Error).message}`,
      );
    }
    const gb = Math.round((bytes / 1024 ** 3) * 100) / 100;

    await this.prisma.platform.update({
      where: { id: platformId },
      data: { realDbGb: gb, realDbGbSyncedAt: new Date() },
    });

    return { databaseName: platform.auroraDatabaseName, bytes, gb };
  }
}
