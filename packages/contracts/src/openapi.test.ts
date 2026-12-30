import { expect, it } from 'vitest';
import doc from '../openapi.json';

type Operation = {
  requestBody?: unknown;
  parameters?: { name: string; in: string; required: boolean; schema: object }[];
};
const paths = doc.paths as unknown as Record<string, Record<string, Operation>>;

it('gives a GET its request schema as query parameters, never as a body', () => {
  expect(Object.keys(paths).filter((p) => paths[p]!.get?.requestBody)).toEqual([]);

  // a defaulted field is optional
  expect(paths['/widgets']!.get!.parameters).toEqual([
    { name: 'page', in: 'query', required: false, schema: expect.objectContaining({}) },
  ]);
  expect(paths['/rates']!.get!.parameters!.map((p) => [p.name, p.in, p.required])).toEqual([
    ['date', 'query', false],
    ['from', 'query', true],
    ['to', 'query', true],
  ]);
});
