import * as v from 'valibot';

const optionalText = v.optional(v.string());

export const loginBody = v.object({ email: optionalText, password: optionalText });

export const authEmailBody = v.object({ email: optionalText });

export const passwordResetBody = v.object({
  email: optionalText,
  code: optionalText,
  token: optionalText,
  newPassword: optionalText,
});

export const registrationVerifyBody = v.object({ email: optionalText, code: optionalText });
export type RegistrationVerificationInput = v.InferOutput<typeof registrationVerifyBody>;

export const registrationBody = v.object({
  email: optionalText,
  password: optionalText,
  confirmPassword: optionalText,
  verificationToken: optionalText,
});
export type RegistrationInput = v.InferOutput<typeof registrationBody>;
