import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';

export const OWNER_ANSWER_LIMIT = 1000;

export const ownerQuestionAnswerBody = v.strictObject({
  answer: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(OWNER_ANSWER_LIMIT)),
});

export const ownerQuestionRoutes = {
  answer: defineRoute({
    method: 'POST',
    path: '/api/owner-questions/:id/answer',
    body: ownerQuestionAnswerBody,
    bodyLimit: 8 * 1024,
    /** `delivered: false` quando a janela de 24h fechou e o dono precisa abrir a conversa. */
    response: responseOf<{ delivered: boolean }>(),
  }),
};
