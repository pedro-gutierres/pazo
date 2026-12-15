import * as v from 'valibot';

export const OWNER_ANSWER_LIMIT = 1000;

export const ownerQuestionAnswerBody = v.strictObject({
  answer: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(OWNER_ANSWER_LIMIT)),
});
