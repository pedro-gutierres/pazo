export {
  createContactAddress,
  deleteContactAddress,
  ensureContact,
  getContactById,
  listContactAddresses,
  listContacts,
  updateContactEmailStatement,
  updateContactNameStatement,
  updateContactNotes,
  type ContactAddressRecord,
  type ContactRecord,
  type EnsureContactInput,
} from './contacts-repo';
export { normalizeContactEmail } from './contact-email';
export { eraseContactsBusiness } from './contacts-erase-repo';
