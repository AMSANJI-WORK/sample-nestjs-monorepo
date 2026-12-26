import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Request, Response } from 'express';

const messages = {
  INVALID_REQUEST: ['Invalid request', 'درخواست نامعتبر است'],
  INVALID_KEY: ['Provide a valid Idempotency-Key', 'کلید درخواست معتبر نیست'],
  UNAUTHORIZED: ['Authentication required', 'ورود الزامی است'],
  FORBIDDEN: ['Insufficient permissions', 'دسترسی ندارید'],
  NOT_FOUND: ['Record not found', 'رکورد پیدا نشد'],
  KEY_REUSED: [
    'Key already used for a different request',
    'کلید برای درخواست دیگری استفاده شده است',
  ],
  INSUFFICIENT_STOCK: ['Insufficient stock', 'موجودی کافی نیست'],
  INTERNAL_ERROR: ['Unexpected error', 'خطای داخلی'],
};
type Code = keyof typeof messages;
const byStatus: Record<number, Code> = {
  400: 'INVALID_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
};
@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const statusCode = error instanceof HttpException ? error.getStatus() : 500;
    const code =
      error instanceof HttpException && Object.hasOwn(messages, error.message)
        ? (error.message as Code)
        : (byStatus[statusCode] ?? 'INTERNAL_ERROR');
    const message = messages[code][request.headers['accept-language']?.startsWith('fa') ? 1 : 0];
    http
      .getResponse<Response>()
      .status(statusCode)
      .json({ statusCode, success: false, message, data: null, errors: [{ code, message }] });
  }
}
