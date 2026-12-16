import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiClientsService, ApiScope, clientHasScope } from './api-clients.service';
import { ProblemException } from './problem';

export const API_SCOPE_KEY = 'externalApiScope';
/** Recurso que lee la ruta (el cliente necesita ese scope o '*'). */
export const ApiScopeRequired = (scope: ApiScope) => SetMetadata(API_SCOPE_KEY, scope);

/**
 * Guard de la API para sistemas: `Authorization: Bearer mik_...`. Las rutas
 * van @Public() para saltarse la sesión de usuario de la web. Deja el cliente
 * en `request.apiClient`.
 *
 * Códigos (los que espera ÁTICA): 401 si la clave falta o no vale, 403 si la
 * clave vale pero no tiene el scope del recurso.
 */
@Injectable()
export class ApiClientGuard implements CanActivate {
  constructor(
    private clients: ApiClientsService,
    private reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authorization: string = request.headers['authorization'] || '';
    const apiKey = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length).trim() : '';
    const client = apiKey ? await this.clients.verify(apiKey) : null;
    if (!client) throw new ProblemException(401, 'Unauthorized', 'Missing, invalid or revoked API key.');

    const scope = this.reflector.getAllAndOverride<ApiScope | undefined>(API_SCOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (scope && !clientHasScope(client, scope)) {
      throw new ProblemException(403, 'Forbidden', `This API key cannot read ${scope}.`);
    }
    request.apiClient = client;
    return true;
  }
}
