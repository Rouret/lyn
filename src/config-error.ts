export class LynConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LynConfigError";
  }
}
