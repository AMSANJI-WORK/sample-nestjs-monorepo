import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import type { Request } from 'express';
import { IdentityService, type Identity } from '../../modules/identity/identity.module';

type AuthRequest = Request & { identity: Identity; traceId: string };
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly identities: IdentityService) {}
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const actor = this.identities.resolve(req.headers.authorization);
    if (!actor) throw new UnauthorizedException();
    if (req.method !== 'GET' && actor.role !== 'seller') throw new ForbiddenException();
    req.identity = actor;
    return true;
  }
}
export const TenantId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<AuthRequest>().identity.tenantId,
);
export const TraceId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthRequest>().traceId,
);
