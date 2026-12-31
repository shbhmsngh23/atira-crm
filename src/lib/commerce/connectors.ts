export const targets = [
  'HubSpot',
  'Salesforce',
  'Zoho',
  'Google Sheets',
] as const;
export type Target = (typeof targets)[number];
type Contact = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
};
const zohoHosts = ['com', 'in', 'eu', 'com.au', 'jp', 'ca', 'sa'];
export function contactRequest(
  target: Target,
  destination: string,
  contact: Contact
) {
  const email = contact.email?.trim() || '';
  const name = contact.name?.trim() || '';
  const phone = contact.phone?.trim() || '';
  if (!name || !email || !/^\S+@\S+\.\S+$/.test(email))
    throw Error('Contact needs a name and email');
  const parts = name.split(/\s+/);
  const last = parts.pop()!;
  const first = parts.join(' ');
  switch (target) {
    case 'HubSpot':
      return {
        url: 'https://api.hubapi.com/crm/v3/objects/contacts/batch/upsert',
        body: {
          inputs: [
            {
              id: email,
              idProperty: 'email',
              properties: {
                email,
                lastname: last,
                ...(first ? { firstname: first } : {}),
                ...(phone ? { phone } : {}),
              },
            },
          ],
        },
      };
    case 'Salesforce':
      if (
        !/^[a-z0-9-]+(?:--[a-z0-9-]+)?(?:\.(?:sandbox|develop))?\.my\.salesforce\.com$/.test(
          destination
        )
      )
        throw Error('Invalid Salesforce domain');
      return {
        url:
          'https://' +
          destination +
          '/services/data/v63.0/sobjects/Contact/Atira_ID__c/' +
          encodeURIComponent(contact.id),
        body: {
          LastName: last,
          Email: email,
          ...(first ? { FirstName: first } : {}),
          ...(phone ? { Phone: phone } : {}),
        },
      };
    case 'Zoho':
      if (!zohoHosts.includes(destination)) throw Error('Invalid Zoho region');
      return {
        url: 'https://www.zohoapis.' + destination + '/crm/v8/Contacts/upsert',
        body: {
          data: [
            {
              Last_Name: last,
              Email: email,
              ...(first ? { First_Name: first } : {}),
              ...(phone ? { Phone: phone } : {}),
            },
          ],
          duplicate_check_fields: ['Email'],
          trigger: [],
        },
      };
    case 'Google Sheets':
      if (!/^[a-zA-Z0-9_-]{15,150}$/.test(destination))
        throw Error('Invalid spreadsheet ID');
      return {
        url:
          'https://sheets.googleapis.com/v4/spreadsheets/' +
          destination +
          '/values/Atira!A:D:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
        body: { values: [[contact.id, name, email, phone]] },
      };
    default:
      throw Error('Unsupported destination');
  }
}
export async function exportContact(
  target: Target,
  destination: string,
  contact: Contact,
  token: string
) {
  const { url, body } = contactRequest(target, destination, contact);
  const response = await fetch(url, {
    method: target === 'Salesforce' ? 'PATCH' : 'POST',
    headers: {
      Authorization:
        (target === 'Zoho' ? 'Zoho-oauthtoken ' : 'Bearer ') + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    cache: 'no-store',
  });
  if (!response.ok) return false;
  if (target === 'Salesforce')
    return response.status === 204 || response.status === 201;
  const result = await response.json();
  if (target === 'Zoho') return result?.data?.[0]?.status === 'success';
  if (target === 'Google Sheets') return result?.updates?.updatedRows === 1;
  return (
    result?.status === 'COMPLETE' &&
    result?.results?.length === 1 &&
    !result?.numErrors
  );
}
