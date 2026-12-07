export class AppError extends Error {
  /** Quando presente, o código usa UPPER_SNAKE_CASE. A mensagem aparece para o usuário. */
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
    readonly headers?: Record<string, string>,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
