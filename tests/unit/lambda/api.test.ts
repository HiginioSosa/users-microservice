import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handler } from '../../../src/lambda/api.js';

describe('Lambda de la API', () => {
  const context = { awsRequestId: 'req-1' } as Context;
  const event = { httpMethod: 'GET', path: '/health', headers: {} } as APIGatewayProxyEvent;

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('responde 503 problem+json sin traza si el arranque falla', async () => {
    vi.stubEnv('MONGODB_URI', '');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await handler(event, context);

    expect(response.statusCode).toBe(503);
    expect(response.headers?.['content-type']).toBe('application/problem+json');
    expect(response.headers?.['retry-after']).toBe('5');
    const body = JSON.parse(response.body) as Record<string, unknown>;
    expect(body).toMatchObject({
      status: 503,
      code: 'service_unavailable',
      correlationId: 'req-1',
    });
    expect(response.body).not.toMatch(/\bat \S+:\d+/);
    expect(errors).toHaveBeenCalledOnce();
    expect(String(errors.mock.calls[0]?.[0])).not.toContain('stack');
  });

  it('reintenta el arranque en la siguiente invocación', async () => {
    vi.stubEnv('MONGODB_URI', '');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await handler(event, context);
    await handler(event, context);

    expect(errors).toHaveBeenCalledTimes(2);
  });
});
