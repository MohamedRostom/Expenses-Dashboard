import { expect, it } from 'vitest';
import { GuardianClient } from '@desk/connectors/guardian/client';
import { GuardianFake } from '@desk/connectors/guardian/fake';
import { createGuardianMockApp } from './guardian.js';

it('answers the real client with what the fake holds, filtered by section', async () => {
  const app = createGuardianMockApp();
  const fetchImpl = ((input: string | URL, init?: RequestInit) =>
    app.request(input, init)) as unknown as typeof fetch;
  const client = new GuardianClient({ apiKey: 'k', fetchImpl, baseUrl: 'http://mocks.test/' });
  const items = await client.latest(['sport', 'football'], 5);
  expect(items).toHaveLength(5);
  expect(items).toEqual(await new GuardianFake().latest(['sport', 'football'], 5));
});
