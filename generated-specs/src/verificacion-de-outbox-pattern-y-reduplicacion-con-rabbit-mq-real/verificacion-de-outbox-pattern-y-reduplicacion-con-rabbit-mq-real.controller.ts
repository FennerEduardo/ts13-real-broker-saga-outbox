import { Body, Controller, Get, Headers, HttpException, HttpStatus, Inject, NotFoundException, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { CommandService } from '../runtime/command-service';
import type { Caller } from '../runtime/contract';
import { DomainValidationError } from './domain/verificacion-de-outbox-pattern-y-reduplicacion-con-rabbit-mq-real.aggregate';
import { JwtTenantGuard, OptionalJwtTenantGuard } from '../auth/jwt-tenant.guard';
import { ERROR_STYLE } from '../http/problem';

const STATUS = { created: HttpStatus.ACCEPTED, replayed: HttpStatus.OK, 'in-progress': HttpStatus.CONFLICT, 'key-reused': HttpStatus.UNPROCESSABLE_ENTITY } as const;

type AuthenticatedRequest = { tenantId: string; caller?: Caller };

/**
 * Domain errors as HTTP: 403 for a missing role, 422 for a broken rule (VALIDATION with the fields, else DOMAIN_RULE).
 * By name: every feature's domain module declares its own classes. `code` is read by the problem filter (api.errors).
 */
export function httpError(err: unknown): unknown {
  const name = (err as Error)?.name;
  if (name === 'ForbiddenError') return new HttpException({ statusCode: 403, message: (err as Error).message, code: 'FORBIDDEN' }, HttpStatus.FORBIDDEN);
  // Another owner's aggregate (BOLA): not found, so its existence is not revealed.
  if (name === 'NotFoundError') return new HttpException({ statusCode: 404, message: (err as Error).message, code: 'NOT_FOUND' }, HttpStatus.NOT_FOUND);
  if (err instanceof DomainValidationError || name === 'DomainValidationError') {
    const errors = (err as { errors?: unknown }).errors;
    return new HttpException({ statusCode: 422, message: (err as Error).message, code: errors ? 'VALIDATION' : 'DOMAIN_RULE', ...(errors ? { errors } : {}) }, HttpStatus.UNPROCESSABLE_ENTITY);
  }
  return err;
}

// ghk:implements VerificacionDeOutboxPatternYReduplicacionConRabbitMqReal
@Controller('api/v1/verificacion-de-outbox-pattern-y-reduplicacion-con-rabbit-mq-real')
export class VerificacionDeOutboxPatternYReduplicacionConRabbitMqRealController {
  constructor(@Inject(CommandService) private readonly commands: CommandService) {}

  /** GET /api/v1/verificacion-de-outbox-pattern-y-reduplicacion-con-rabbit-mq-real?field=value&page=1&size=20: the tenant's Verificación de Outbox Pattern y Reduplicación con RabbitMQ Real aggregates (the List queries of the feature). */
  @Get()
  @UseGuards(JwtTenantGuard)
  async list(@Query() query: Record<string, string>, @Req() req: AuthenticatedRequest) {
    const { page, size, ...filters } = query ?? {};
    try {
      return await this.commands.list(req.tenantId, 'VerificacionDeOutboxPatternYReduplicacionConRabbitMqReal', filters, Number(page ?? 1), Number(size ?? 20), req.caller);
    } catch (err) {
      throw httpError(err);
    }
  }

  /** GET /api/v1/verificacion-de-outbox-pattern-y-reduplicacion-con-rabbit-mq-real/:id: one Verificación de Outbox Pattern y Reduplicación con RabbitMQ Real (the Get query of the feature). */
  @Get(':id')
  @UseGuards(JwtTenantGuard)
  async get(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    let item;
    try {
      item = await this.commands.get(req.tenantId, 'VerificacionDeOutboxPatternYReduplicacionConRabbitMqReal', id, req.caller);
    } catch (err) {
      throw httpError(err);
    }
    if (!item) throw new NotFoundException(`VerificacionDeOutboxPatternYReduplicacionConRabbitMqReal ${id} was not found`);
    return item;
  }

  /** POST /api/v1/verificacion-de-outbox-pattern-y-reduplicacion-con-rabbit-mq-real/:id/:command (process_verificacion_de_outbox_pattern_y_reduplicacion_con_rabbit_mq_real) */
  @Post(':id/:command')
  @UseGuards(JwtTenantGuard)
  async handle(
    @Param('id') id: string,
    @Param('command') command: string,
    @Body() payload: Record<string, unknown> | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Headers('traceparent') traceparent: string | undefined,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: { status(code: number): unknown }
  ) {
    let result;
    try {
      result = await this.commands.handle({ tenantId: req.tenantId, aggregateType: 'VerificacionDeOutboxPatternYReduplicacionConRabbitMqReal', aggregateId: id, command, payload: payload ?? {}, idempotencyKey, traceparent, caller: req.caller });
    } catch (err) {
      throw httpError(err);
    }
    // RFC 9457: a request still in progress is a problem, not a command result.
    if (result.status === 'in-progress' && ERROR_STYLE === 'problem') {
      throw new HttpException({ statusCode: 409, message: 'A request with this Idempotency-Key is still in progress', code: 'IDEMPOTENCY_IN_PROGRESS' }, HttpStatus.CONFLICT);
    }
    // 3.8.0 PD-02: the same Idempotency-Key with another body.
    if (result.status === 'key-reused' && ERROR_STYLE === 'problem') {
      throw new HttpException({ statusCode: 422, message: 'This Idempotency-Key was used with another request body', code: 'IDEMPOTENCY_KEY_REUSED' }, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    res.status(STATUS[result.status]);
    return result;
  }
}
