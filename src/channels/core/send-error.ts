/** Envio que a Meta não confirmou. Cada canal herda daqui e diz o que a falha significa. */
export abstract class ChannelSendError extends Error {
  /** A mensagem com certeza não saiu; sem essa certeza, ninguém pode mandar de novo. */
  abstract readonly definitelyUnsent: boolean;
  /** Vale tentar de novo mais tarde. */
  abstract readonly retryable: boolean;
  /** O problema é a conta ou a chave dela, não a mensagem. */
  abstract readonly accountError: boolean;
}
