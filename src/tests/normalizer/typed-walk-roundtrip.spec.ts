import { assert, describe, expect, expectTypeOf, test } from 'vitest';
import { denormalize, normalize } from '../../normalizer';
import { LookupErrorCode, OperationName } from '../../normalizer/errors';
import { listOf, schema } from '../../normalizer/typed-walk';
import { watchErrors } from '../shared/watch-errors';

// Only the nested data types are declared, as with the real library.
type User = { id: string; name: string };
type Comment = { id: string; body: string; author: User };
type Post = {
  id: string;
  title: string;
  author: User;
  reviewer?: User;
  comments: Comment[];
};

// The typed walk.
const user = schema<User>().entity('users', {});
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  reviewer: user,
  comments: listOf(comment)
});

const ada: User = { id: 'u1', name: 'Ada' };
const bob: User = { id: 'u2', name: 'Bob' };
const createPosts = (): Post[] => [
  {
    id: 'p1',
    title: 'First',
    author: ada,
    reviewer: bob,
    comments: [
      { id: 'c1', body: 'Hi', author: ada },
      { id: 'c2', body: 'Yes', author: bob }
    ]
  },
  { id: 'p2', title: 'Second', author: bob, comments: [] }
];

type IsOptional<T, Key extends keyof T> = {} extends Pick<T, Key>
  ? 'optional'
  : 'required';

describe('typed walk: writing', () => {
  test('mistakes are reported at the call', () => {
    const calls = () => {
      // @ts-expect-error A post needs a title.
      normalize({ id: 'p1', author: ada, comments: [] }, post);
      // @ts-expect-error The author is a user, not a string.
      normalize({ id: 'p1', title: 'A', author: 'u1', comments: [] }, post);
      // @ts-expect-error One post where a list of posts is declared.
      normalize({ id: 'p1', title: 'A', author: ada, comments: [] }, listOf(post));
    };

    expect(calls).toBeTypeOf('function');
  });
});

describe('typed walk: there and back', () => {
  test('write with the typed walk, read with the typed walk', () => {
    const normalized = normalize(createPosts(), listOf(post));
    assert.isDefined(normalized);
    const { result, entities } = normalized;

    const back: Post[] | undefined = denormalize(
      result,
      listOf(post),
      entities
    );
    assert.isDefined(back);
    const [first] = back;

    expect(back).toEqual(createPosts());
    expect(first?.comments[0]?.author).toBe(first?.author);
    if (first !== undefined) {
      expectTypeOf<IsOptional<typeof first, 'author'>>().toEqualTypeOf<'required'>();
      expectTypeOf<IsOptional<typeof first, 'reviewer'>>().toEqualTypeOf<'optional'>();
    }
  });

  test('an id that is not stored is an error on reading', () => {
    const normalized = normalize(createPosts(), listOf(post));
    assert.isDefined(normalized);
    const reported = watchErrors();

    expect(denormalize('gone', post, normalized.entities)).toBeUndefined();
    expect(reported).toEqual([
      {
        operation: OperationName.DENORMALIZE,
        message: 'Bucket "posts", id "gone": the id must name a stored entity.',
        details: {
          code: LookupErrorCode.NOT_STORED,
          bucket: 'posts',
          id: 'gone'
        }
      }
    ]);
  });
});
