import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import type { GraphAdapterMutationEvent } from '../../adapter';
import {
  InputErrorCode,
  OperationName,
  type ErrorDetails,
  type OperationNameType
} from '../../normalizer/errors';
import {
  createSeedGraphAdapter,
  type SeedGraphAdapter
} from '../shared/graph-schema';
import { createGraphSeedPayload } from '../shared/graph-seed';
import { watchErrors } from '../shared/watch-errors';

/**
 * What the adapter accepts at its entry points. Input that breaks a rule is
 * not repaired and not ignored: the call reports the error and answers
 * `undefined`, and the store is left exactly as it was.
 */

/**
 * TEST-ONLY. Hands any value to a parameter typed `string`, the way calling
 * code that TypeScript does not check (plain JavaScript, parsed JSON) can.
 */
const untyped = (value: unknown): string => {
  // @ts-expect-error On purpose: the tests pass what the types forbid.
  return value;
};

type SeededAdapter = {
  adapter: SeedGraphAdapter;
  events: GraphAdapterMutationEvent[];
  /** Everything a reader could see, to compare before and after a call. */
  snapshot: () => unknown;
};

const createSeededAdapter = (): SeededAdapter => {
  const events: GraphAdapterMutationEvent[] = [];
  const adapter = createSeedGraphAdapter(createStore(), {
    onMutation: event => {
      events.push(event);
    }
  });
  adapter.ingestPayload(createGraphSeedPayload());
  events.length = 0;

  const snapshot = (): unknown => {
    const posts = adapter.query.bucket('posts');
    const users = adapter.query.bucket('users');

    return {
      postIds: posts.idList(),
      posts: posts.idList().map(id => posts.entityRecord(id)),
      p1Comments: posts.relationIdList('p1', 'comments'),
      userIds: users.idList(),
      result: adapter.query.result()
    };
  };

  return { adapter, events, snapshot };
};

type EntityCall = {
  name: OperationNameType;
  run: (adapter: SeedGraphAdapter, bucketKey: string, id: string) => unknown;
};

/** Every entry point that takes a bucket key and the id of an entity. */
const entityCalls: EntityCall[] = [
  {
    name: OperationName.CRUD_CREATE,
    run: (adapter, bucketKey, id) =>
      adapter.crud.create({ bucketKey, id, entity: { title: 'x' } })
  },
  {
    name: OperationName.CRUD_READ,
    run: (adapter, bucketKey, id) => adapter.crud.read({ bucketKey, id })
  },
  {
    name: OperationName.CRUD_UPDATE,
    run: (adapter, bucketKey, id) =>
      adapter.crud.update({ bucketKey, id, partial: { title: 'x' } })
  },
  {
    name: OperationName.CRUD_UPSERT,
    run: (adapter, bucketKey, id) =>
      adapter.crud.upsert({ bucketKey, id, partial: { title: 'x' } })
  },
  {
    name: OperationName.CRUD_REMOVE,
    run: (adapter, bucketKey, id) => adapter.crud.remove({ bucketKey, id })
  },
  {
    name: OperationName.RELATION_OPS_APPEND_IDS,
    run: (adapter, bucketKey, id) =>
      adapter.relationOps.appendIds({
        bucketKey,
        id,
        relationPath: 'comments',
        ids: ['c2']
      })
  }
];

describe('the id of an entity at the adapter entry points', () => {
  test.for(entityCalls)(
    '[$name] rejects an id that is not a string',
    ({ name, run }) => {
      const { adapter, events, snapshot } = createSeededAdapter();
      const before = snapshot();
      const reported = watchErrors();

      expect(run(adapter, 'posts', untyped(7))).toBeUndefined();
      expect(reported).toEqual([
        {
          operation: name,
          message:
            'Bucket "posts": the id must be a non-empty string, got number.',
          details: {
            code: InputErrorCode.ID_NOT_VALID,
            bucket: 'posts',
            found: 'number'
          }
        }
      ]);

      expect(snapshot()).toEqual(before);
      expect(events).toEqual([]);
    }
  );

  test.for(entityCalls)(
    '[$name] rejects the empty string as an id',
    ({ name, run }) => {
      const { adapter, events, snapshot } = createSeededAdapter();
      const before = snapshot();
      const reported = watchErrors();

      expect(run(adapter, 'posts', '')).toBeUndefined();
      expect(reported).toEqual([
        {
          operation: name,
          message:
            'Bucket "posts": the id must be a non-empty string, got an empty string.',
          details: {
            code: InputErrorCode.ID_NOT_VALID,
            bucket: 'posts',
            found: 'an empty string'
          }
        }
      ]);

      expect(snapshot()).toEqual(before);
      expect(events).toEqual([]);
    }
  );
});

type RejectedIds = {
  id: string;
  ids: readonly unknown[];
  message: string;
  /** Where the first rejected entry sits, and what it is. */
  index: number;
  found: string;
};

const rejectedIdLists: RejectedIds[] = [
  {
    id: 'a number',
    ids: ['c2', 7],
    message:
      'Bucket "posts", list "comments", index 1: the entry must be a non-empty string, got number.',
    index: 1,
    found: 'number'
  },
  {
    id: 'the empty string',
    ids: ['c2', 'c3', ''],
    message:
      'Bucket "posts", list "comments", index 2: the entry must be a non-empty string, got an empty string.',
    index: 2,
    found: 'an empty string'
  }
];

type RelationWrite = {
  name: string;
  run: (adapter: SeedGraphAdapter, ids: string[]) => boolean | undefined;
};

/** Every relation operation, each writing to the comments of posts/p1. */
const relationWrites: RelationWrite[] = [
  {
    name: 'appendIds',
    run: (adapter, ids) =>
      adapter.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids
      })
  }
];

describe('the ids handed to a relation operation', () => {
  /** Hands a list of any values to `ids`, which is typed as strings. */
  const untypedIds = (values: readonly unknown[]): string[] =>
    values.map(untyped);

  for (const { name, run } of relationWrites) {
    test.for(rejectedIdLists)(
      `[${name}] rejects a list that holds $id`,
      ({ ids, message, index, found }) => {
        const { adapter, events, snapshot } = createSeededAdapter();
        const before = snapshot();
        const reported = watchErrors();

        expect(run(adapter, untypedIds(ids))).toBeUndefined();
        expect(reported).toEqual([
          {
            operation: `relationOps.${name}`,
            message,
            details: {
              code: InputErrorCode.LIST_HOLDS_NON_ID,
              bucket: 'posts',
              list: 'comments',
              index,
              found,
              ids
            }
          }
        ]);

        expect(snapshot()).toEqual(before);
        expect(events).toEqual([]);
      }
    );
  }
});

describe('a bucket the schema does not describe', () => {
  const unknownBucket = {
    message: 'Bucket "drafts": the schema must describe the bucket.',
    details: { code: InputErrorCode.BUCKET_NOT_DESCRIBED, bucket: 'drafts' }
  };

  test.for(entityCalls)('[$name] rejects it', ({ name, run }) => {
    const { adapter, events, snapshot } = createSeededAdapter();
    const before = snapshot();
    const reported = watchErrors();

    expect(run(adapter, 'drafts', 'd1')).toBeUndefined();
    expect(reported).toEqual([{ operation: name, ...unknownBucket }]);

    expect(snapshot()).toEqual(before);
    expect(adapter.query.bucket('drafts').idList()).toEqual([]);
    expect(events).toEqual([]);
  });

  test('[ingestPayload] rejects it and stores nothing of the payload', () => {
    const { adapter, events, snapshot } = createSeededAdapter();
    const before = snapshot();
    const reported = watchErrors();

    expect(
      adapter.ingestPayload({
        entities: {
          // A described bucket first: it must not be stored either.
          posts: { p9: { id: 'p9', title: 'Post 9', comments: [] } },
          drafts: { d1: { id: 'd1', title: 'Draft 1' } }
        },
        result: 'p9'
      })
    ).toBeUndefined();
    expect(reported).toEqual([
      { operation: OperationName.INGEST_PAYLOAD, ...unknownBucket }
    ]);

    expect(snapshot()).toEqual(before);
    expect(adapter.query.bucket('drafts').idList()).toEqual([]);
    expect(events).toEqual([]);
  });
});

type RejectedEntity = {
  id: string;
  /** The key the entity sits under in the `posts` bucket of the payload. */
  key: string;
  entity: Record<string, unknown>;
  message: string;
  details: ErrorDetails;
};

const rejectedPayloadEntities: RejectedEntity[] = [
  {
    id: 'an id that is a number',
    key: '7',
    entity: { id: 7, title: 'Post 7', comments: [] },
    message: 'Bucket "posts": the id must be a non-empty string, got number.',
    details: {
      code: InputErrorCode.ID_NOT_VALID,
      bucket: 'posts',
      found: 'number',
      entity: { id: 7, title: 'Post 7', comments: [] }
    }
  },
  {
    id: 'an id that differs from its key',
    key: 'p9',
    entity: { id: 'p8', title: 'Post 9', comments: [] },
    message:
      'Bucket "posts", key "p9": the id of the entity must equal its key, got "p8".',
    details: {
      code: InputErrorCode.ID_DIFFERS_FROM_KEY,
      bucket: 'posts',
      key: 'p9',
      id: 'p8',
      entity: { id: 'p8', title: 'Post 9', comments: [] }
    }
  },
  {
    id: 'a declared list that holds a number',
    key: 'p9',
    entity: { id: 'p9', title: 'Post 9', comments: ['c1', 7] },
    message:
      'Bucket "posts", list "comments", index 1: the entry must be a non-empty string, got number.',
    details: {
      code: InputErrorCode.LIST_HOLDS_NON_ID,
      bucket: 'posts',
      list: 'comments',
      index: 1,
      found: 'number',
      ids: ['c1', 7]
    }
  },
  {
    id: 'a declared list that is a single id',
    key: 'p9',
    entity: { id: 'p9', title: 'Post 9', comments: 'c1' },
    message:
      'Bucket "posts", list "comments": the value must be a list of string ids, got string.',
    details: {
      code: InputErrorCode.LIST_NOT_A_LIST,
      bucket: 'posts',
      list: 'comments',
      found: 'string',
      value: 'c1'
    }
  }
];

describe('the entities of an ingested payload', () => {
  test.for(rejectedPayloadEntities)(
    'rejects $id and stores nothing of the payload',
    ({ key, entity, message, details }) => {
      const { adapter, events, snapshot } = createSeededAdapter();
      const before = snapshot();
      const reported = watchErrors();

      expect(
        adapter.ingestPayload({
          entities: {
            // Valid entities before the faulty one: not stored either.
            users: { u9: { id: 'u9', name: 'Grace' } },
            posts: {
              p8: { id: 'p8', title: 'Post 8', comments: [] },
              [key]: entity
            }
          },
          result: 'p8'
        })
      ).toBeUndefined();
      expect(reported).toEqual([
        { operation: OperationName.INGEST_PAYLOAD, message, details }
      ]);

      expect(snapshot()).toEqual(before);
      expect(events).toEqual([]);
    }
  );

  test('a declared list that is missing or null means "no list"', () => {
    const { adapter } = createSeededAdapter();

    adapter.ingestPayload({
      entities: {
        posts: {
          p8: { id: 'p8', title: 'Post 8' },
          p9: { id: 'p9', title: 'Post 9', comments: null }
        }
      },
      result: undefined
    });

    const posts = adapter.query.bucket('posts');
    expect(posts.entityRecord('p8')).toEqual({ id: 'p8', title: 'Post 8' });
    expect(posts.entityRecord('p9')).toEqual({
      id: 'p9',
      title: 'Post 9',
      comments: null
    });
    expect(posts.relationIdList('p8', 'comments')).toEqual([]);
    expect(posts.relationIdList('p9', 'comments')).toEqual([]);
  });
});

type RejectedPartial = {
  id: string;
  partial: Record<string, unknown>;
  message: string;
  details: ErrorDetails;
};

const rejectedPartials: RejectedPartial[] = [
  {
    id: 'a declared list that holds a number',
    partial: { comments: ['c1', 7] },
    message:
      'Bucket "posts", list "comments", index 1: the entry must be a non-empty string, got number.',
    details: {
      code: InputErrorCode.LIST_HOLDS_NON_ID,
      bucket: 'posts',
      list: 'comments',
      index: 1,
      found: 'number',
      ids: ['c1', 7]
    }
  },
  {
    id: 'a declared list that is a single id',
    partial: { comments: 'c1' },
    message:
      'Bucket "posts", list "comments": the value must be a list of string ids, got string.',
    details: {
      code: InputErrorCode.LIST_NOT_A_LIST,
      bucket: 'posts',
      list: 'comments',
      found: 'string',
      value: 'c1'
    }
  }
];

type PartialWrite = {
  name: string;
  operation: OperationNameType;
  /** The id of the post the write targets. */
  postId: string;
  run: (
    adapter: SeedGraphAdapter,
    postId: string,
    partial: Record<string, unknown>
  ) => unknown;
};

/** The CRUD write the rejected records are tried on. */
const partialWrites: PartialWrite[] = [
  {
    name: 'crud.create of a new entity',
    operation: OperationName.CRUD_CREATE,
    postId: 'p9',
    run: (adapter, id, entity) =>
      adapter.crud.create({ bucketKey: 'posts', id, entity })
  }
];

describe('the record handed to a CRUD write', () => {
  for (const { name, operation, postId, run } of partialWrites) {
    test.for(rejectedPartials)(
      `[${name}] rejects $id`,
      ({ partial, message, details }) => {
        const { adapter, events, snapshot } = createSeededAdapter();
        const before = snapshot();
        const reported = watchErrors();

        expect(run(adapter, postId, partial)).toBeUndefined();
        expect(reported).toEqual([{ operation, message, details }]);

        // Nothing is left behind, not even an empty new entity.
        expect(snapshot()).toEqual(before);
        expect(events).toEqual([]);
      }
    );
  }
});
