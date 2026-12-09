export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = 'error',
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new AppError(400, msg, 'bad_request', details);
export const notFound = (msg = 'Not found') => new AppError(404, msg, 'not_found');
export const conflict = (msg: string) => new AppError(409, msg, 'conflict');

/** Error from an external API (OpenAI / ElevenLabs), shown to the user verbatim (after redaction). */
export class ProviderError extends AppError {
  constructor(provider: string, status: number, message: string) {
    super(status >= 400 && status < 500 ? 422 : 502, `${provider}: ${message}`, 'provider_error');
  }
}

export class MissingKeyError extends AppError {
  constructor(provider: 'OpenAI' | 'ElevenLabs') {
    super(
      412,
      `${provider} API key is not configured. Open Settings and add it, or enable Test mode to try the workflow without API calls.`,
      'missing_key',
    );
  }
}
