export class AppError extends Error {
  /** O código usa UPPER_SNAKE_CASE e a mensagem aparece para o usuário. */
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
