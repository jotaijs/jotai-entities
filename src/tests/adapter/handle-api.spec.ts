import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';

import { createSeedGraphAdapter } from '../shared/graph-schema';

describe('graph adapter handle API', () => {
  test('appendIds runs only when the relation owner exists', () => {
    const adapter = createSeedGraphAdapter(createStore());

    expect(
      adapter.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'missing',
        relationPath: 'comments',
        ids: ['c2']
      })
    ).toBe(false);

    expect(adapter.query.bucket('posts').entityRecord('missing')).toBeUndefined();

    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Post 1', comments: ['c1'] }
    });

    expect(
      adapter.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids: ['c2']
      })
    ).toBe(true);

    expect(
      adapter.query.bucket('posts').relationIdList('p1', 'comments')
    ).toEqual(['c1', 'c2']);
  });
});
