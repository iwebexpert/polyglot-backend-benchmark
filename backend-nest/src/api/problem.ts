import { STATUS_CODES } from 'node:http';

import {
  type ArgumentMetadata,
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
  type PipeTransform,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';

import { ValidationError } from '../mortgage/index.js';
import { ProgramNotFoundError } from '../programs.store.js';
import type { ErrorModel } from './contract.js';

type ErrorDetail = NonNullable<ErrorModel['errors']>[number];

/** An error response in RFC 9457 problem details format. */
export class ProblemException extends Error {
  readonly problem: ErrorModel;

  constructor(status: number, detail: string, errors?: ErrorDetail[]) {
    super(detail);
    this.problem = { status, title: STATUS_CODES[status], detail, ...(errors && { errors }) };
  }
}

/** Standard Schema issue, as produced by Zod. `keys` lists unknown properties. */
type Issue = { message: string; path?: ReadonlyArray<PropertyKey | { key: PropertyKey }>; keys?: string[] };

class SchemaIssues extends Error {
  constructor(readonly issues: readonly Issue[]) {
    super('schema validation failed');
  }
}

/**
 * Validates route parameters against their schemas (Nest's
 * StandardSchemaValidationPipe) and reports failures as 422 problems with
 * locations like `body.price` or `path.id`, as the Go API does.
 */
export class SchemaValidationPipe implements PipeTransform {
  readonly #pipe = new StandardSchemaValidationPipe({ exceptionFactory: (issues) => new SchemaIssues(issues) });

  async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    try {
      return await this.#pipe.transform(value, metadata);
    } catch (error) {
      if (!(error instanceof SchemaIssues)) throw error;
      const root = metadata.type === 'body' ? 'body' : `${metadata.type === 'param' ? 'path' : metadata.type}.${metadata.data}`;
      throw new ProblemException(422, 'validation failed', error.issues.flatMap((issue) => toDetails(root, issue)));
    }
  }
}

function toDetails(root: string, issue: Issue): ErrorDetail[] {
  const location = [root, ...(issue.path ?? []).map((s) => String(typeof s === 'object' ? s.key : s))].join('.');
  // Zod reports unknown properties as one issue on the object; split it per property.
  if (issue.keys?.length) return issue.keys.map((key) => ({ location: `${location}.${key}`, message: 'unexpected property' }));
  return [{ location, message: issue.message }];
}

/** Turns every error into an `application/problem+json` response. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  readonly #logger = new Logger(ProblemFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const problem = this.toProblem(exception);
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(problem.status ?? 500)
      .type('application/problem+json')
      .json(problem);
  }

  private toProblem(exception: unknown): ErrorModel {
    if (exception instanceof ProblemException) return exception.problem;
    if (exception instanceof ValidationError) {
      const errors = exception.errors.map((e) => ({
        location: e.field ? `body.${e.field}` : 'body',
        message: e.message,
        value: e.value,
      }));
      return new ProblemException(422, 'validation failed', errors).problem;
    }
    if (exception instanceof ProgramNotFoundError) return new ProblemException(404, exception.message).problem;
    if (exception instanceof HttpException) return new ProblemException(exception.getStatus(), exception.message).problem;

    // Unknown errors are logged, never sent to the client.
    this.#logger.error(exception);
    return new ProblemException(500, 'internal error').problem;
  }
}
