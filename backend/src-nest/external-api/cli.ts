/**
 * Gestión de claves de la API para sistemas, desde el servidor:
 *
 *   node dist/external-api/cli.js list
 *   node dist/external-api/cli.js create --name "ÁTICA QA" --anonymize [--scopes a,b] [--platforms code1,code2]
 *   node dist/external-api/cli.js revoke --name "ÁTICA QA"
 *
 * `create` escribe la clave en un fichero 600 (--out, por defecto
 * ./api-key-<nombre>.txt) en vez de en pantalla: es la única vez que existe en
 * claro. Sin --anonymize la clave recibe datos personales reales.
 */
import 'reflect-metadata';
import { writeFileSync } from 'fs';
import { PrismaClient } from '@prisma/client';
import { ApiClientsService } from './api-clients.service';

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const prisma = new PrismaClient();
  const service = new ApiClientsService(prisma as any);
  try {
    if (command === 'list') {
      for (const c of await service.list()) {
        console.log(
          [
            c.name,
            `prefix=${c.keyPrefix}`,
            `scopes=${c.scopes.join(',')}`,
            `platforms=${c.platformIds.length ? c.platformIds.length : 'all'}`,
            `anonymize=${c.anonymize}`,
            `lastUsed=${c.lastUsedAt?.toISOString() ?? '-'}`,
            c.revokedAt ? `REVOKED ${c.revokedAt.toISOString()}` : 'active',
          ].join('\t'),
        );
      }
    } else if (command === 'create') {
      const name = arg(args, 'name');
      if (!name) throw new Error('--name es obligatorio');
      const scopes = (arg(args, 'scopes') ?? '*').split(',').map((s) => s.trim()).filter(Boolean);
      const codes = (arg(args, 'platforms') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const platforms = codes.length ? await prisma.platform.findMany({ where: { code: { in: codes } } }) : [];
      const missing = codes.filter((code) => !platforms.some((p) => p.code === code));
      if (missing.length) throw new Error(`Plataformas desconocidas: ${missing.join(', ')}`);
      const anonymize = args.includes('--anonymize');
      if (anonymize && (process.env.EXTERNAL_API_ANONYMIZATION_SECRET ?? '').length < 32) {
        throw new Error('Falta EXTERNAL_API_ANONYMIZATION_SECRET (mín. 32 caracteres) en el entorno.');
      }
      const { client, apiKey } = await service.create({
        name,
        scopes,
        platformIds: platforms.map((p) => p.id),
        anonymize,
      });
      const out = arg(args, 'out') ?? `./api-key-${name.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-')}.txt`;
      writeFileSync(out, `${apiKey}\n`, { mode: 0o600 });
      console.log(`Creado "${client.name}" (prefix ${client.keyPrefix}, anonymize=${client.anonymize}). Clave en ${out}`);
    } else if (command === 'revoke') {
      const name = arg(args, 'name');
      if (!name) throw new Error('--name es obligatorio');
      const c = await service.revoke(name);
      console.log(`Revocado "${c.name}".`);
    } else {
      console.log('Uso: list | create --name N [--anonymize] [--scopes a,b] [--platforms c1,c2] [--out fichero] | revoke --name N');
      process.exitCode = 2;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
