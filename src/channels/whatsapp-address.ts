export function whatsappContactPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const phone = value.trim().replace(/^\+/, '');
  return /^\d{1,15}$/.test(phone) ? phone : null;
}

export function whatsappBsuid(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Z]{2}\.(?:ENT\.)?[a-zA-Z0-9]{1,128}$/.test(value)
    ? value
    : null;
}

export function whatsappRecipient(address: string) {
  return whatsappBsuid(address) ? { recipient: address } : { to: address };
}
