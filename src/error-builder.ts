import { LynConfigError } from "#lyn/config-error";
import { LynError } from "#lyn/error";
import { HTTP_STATUS, isErrorStatus } from "#lyn/http-status";

type Parts = {
  readonly code?: string;
  readonly status?: number;
  readonly message?: string;
  readonly cause?: unknown;
  readonly headers: readonly (readonly [name: string, value: string])[];
};

const checkedStatus = (status: number) => {
  if (!isErrorStatus(status)) {
    throw new LynConfigError(`Error status must be an integer from 400 to 599, got ${status}`);
  }
  return status;
};

export class ErrorBuilder<
  HasCode extends boolean = false,
  HasStatus extends boolean = false,
  HasMessage extends boolean = false,
> {
  // Phantom field: makes the three flags part of the type, so build() can require them.
  declare private readonly set: { code: HasCode; status: HasStatus; message: HasMessage };

  private constructor(private readonly parts: Parts) {}

  private with<C extends boolean, S extends boolean, M extends boolean>(
    parts: Partial<Parts>
  ): ErrorBuilder<C, S, M> {
    return new ErrorBuilder({ ...this.parts, ...parts });
  }

  private static readonly empty = new ErrorBuilder({ headers: [] });

  static status(status: number): ErrorBuilder<false, true, false> {
    return ErrorBuilder.empty.status(status);
  }

  static code(code: string): ErrorBuilder<true, false, false> {
    return ErrorBuilder.empty.code(code);
  }

  static message(message: string): ErrorBuilder<false, false, true> {
    return ErrorBuilder.empty.message(message);
  }

  static badRequest(code: string, message: string) {
    return ErrorBuilder.status(HTTP_STATUS.BAD_REQUEST).code(code).message(message);
  }

  static unauthorized(code: string, message: string) {
    return ErrorBuilder.status(HTTP_STATUS.UNAUTHORIZED).code(code).message(message);
  }

  static forbidden(code: string, message: string) {
    return ErrorBuilder.status(HTTP_STATUS.FORBIDDEN).code(code).message(message);
  }

  static notFound(code: string, message: string) {
    return ErrorBuilder.status(HTTP_STATUS.NOT_FOUND).code(code).message(message);
  }

  static conflict(code: string, message: string) {
    return ErrorBuilder.status(HTTP_STATUS.CONFLICT).code(code).message(message);
  }

  static tooManyRequests(code: string, message: string) {
    return ErrorBuilder.status(HTTP_STATUS.TOO_MANY_REQUESTS).code(code).message(message);
  }

  status(status: number): ErrorBuilder<HasCode, true, HasMessage> {
    return this.with({ status: checkedStatus(status) });
  }

  code(code: string): ErrorBuilder<true, HasStatus, HasMessage> {
    return this.with({ code });
  }

  message(message: string): ErrorBuilder<HasCode, HasStatus, true> {
    return this.with({ message });
  }

  cause(cause: unknown): ErrorBuilder<HasCode, HasStatus, HasMessage> {
    return this.with({ cause });
  }

  header(name: string, value: string): ErrorBuilder<HasCode, HasStatus, HasMessage> {
    return this.with({ headers: [...this.parts.headers, [name, value]] });
  }

  build(this: ErrorBuilder<true, true, true>): LynError {
    const { code, status, message, cause, headers } = this.parts;
    const error = new LynError(code!, status!, message!, cause);
    for (const [name, value] of headers) error.headers.append(name, value);
    return error;
  }
}
