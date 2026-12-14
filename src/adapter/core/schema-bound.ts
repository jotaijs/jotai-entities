import type { Atom } from 'jotai/vanilla';
import { denormalize, normalize } from '../../normalizer';
import type { ValueOf } from 'type-fest';
import type {
  ExtractInputType,
  ListRelationPathsByBucket,
  NormalizedData,
  NormalizedEntities,
  NormalizedResult,
  RelationLinksByBucket,
  SchemaNode
} from '../../normalizer';
import { createRelationResolver } from '../common/schema-relations';
import type { KeyRecords } from '../../utils/type-utils';
import type {
  AdapterStore,
  EntityRecord,
  RELATION_LINKS,
  RELATION_PATHS
} from '../common/types';
import type { GraphAdapterHandle } from './types';
import { buildGraphAdapterWithIngest } from './runtime';

/**
 * Ensures that the provided type conforms to an EntityRecord.
 * Falls back to EntityRecord if it doesn't.
 * This completely DRYs up our mapped type bucket validators!
 */
type EnsureEntityRecord<T> = T extends EntityRecord ? T : EntityRecord;

/**
 * The entities of a literal schema as the normalized data keeps them: per
 * bucket, a dictionary of the entities by id.
 *
 * 1. One key per bucket the schema reaches.
 * 2. The value is the dictionary of that bucket.
 *    `EntityBucketMapFromSchema` takes the entity out of it.
 * 3. It gives the same type as `NormalizedEntities<S>`.
 *    The condition `extends infer Buckets` is always true and hands that
 *    type back. It is there only to save the compiler work.
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', { author: user });
 *
 * type Buckets = ResolvedEntities<[typeof post]>;
 * // => {
 * //   posts: Dictionary<{ id: string; title: string; author: string }>;
 * //   users: Dictionary<{ id: string; name: string }>;
 * // }
 * // 1. `Dictionary<T>` is `{ [id: string]: T | undefined }`: the entities
 * //    of one bucket by id.
 * // 2. `author` is a `string`: the stored post holds the id of its user.
 *
 * @template S The root schema the adapter is created with.
 * @returns The buckets of the schema, each a dictionary of its entities.
 */
type ResolvedEntities<S> =
  NormalizedEntities<S> extends infer Buckets ? Buckets : never;

/**
 * The entities of a literal schema by bucket: the `EntityBucketMap` of the
 * schema.
 *
 * 1. One key per bucket the schema reaches.
 * 2. The value names the entity of the bucket as it is stored, not the
 *    dictionary the normalized data keeps for it.
 *
 * Type parameters:
 * - `S`: the root schema the adapter is created with
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', { author: user });
 *
 * type Entities = EntityBucketMapFromSchema<[typeof post]>;
 * // => {
 * //   posts: { id: string; title: string; author: string };
 * //   users: { id: string; name: string };
 * // }
 * // 1. `users` is a bucket of the schema: the relation `author` leads to
 * //    it.
 * // 2. `author` is a `string`: the stored post holds the id of its user.
 */
type EntityBucketMapFromSchema<S> = {
  [K in keyof ResolvedEntities<S> & string]: EnsureEntityRecord<
    NonNullable<ValueOf<ResolvedEntities<S>[K]>>
  >;
};

/**
 * The list relation paths each bucket's schema declares, so the relation
 * APIs of the adapter accept those paths and no others.
 *
 * The paths are derived: they are read off the links, not from the schema.
 *
 * ```text
 * the schema             -->  the links                -->  the paths
 * what is declared            every relation                the lists, by name
 *
 * posts
 *   author: user         -->  entity, to users
 *   comments: [comment]  -->  entityList, to comments  -->  'comments'
 *   meta:
 *     reviewers: [user]  -->  entityList, to users     -->  'meta.reviewers'
 * comments               -->  no relation              -->  never
 * users                  -->  no relation              -->  never
 * ```
 *
 * 1. The first arrow is `RelationLinksByBucket<S>`: per bucket, a tree with
 *    a link where a relation is declared. `WithRelationLinksFromSchema`
 *    holds it. `LinkedEntityOf` and `EntityFieldsOf` read it.
 * 2. The second arrow is `ListRelationPathsByBucket<S>`: a link of the kind
 *    `entityList` gets a path, the way to it with dots. `author` holds one
 *    entity and stops at the links. A link inside a list has no path.
 * 3. This type holds the result as the tag `WithRelationPaths` attaches:
 *    one record per bucket (`KeyRecords`). `BucketRelationPath` reads it,
 *    for the path a call takes.
 * 4. `in out S` states that the tag belongs to its schema alone: the tag of
 *    one schema is not taken for the tag of a wider or a narrower one. It
 *    changes nothing in what the tag holds.
 * 5. It has to be stated. Left to be worked out, a graph is refused where
 *    it is passed to a function that names its bucket map.
 *
 * Type parameters:
 * - `S`: the root schema the adapter is created with
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string };
 * type Post = {
 *   id: string;
 *   title: string;
 *   author: User;
 *   comments: Comment[];
 *   meta: { reviewers: User[] };
 * };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments');
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: [comment],
 *   meta: { reviewers: [user] }
 * });
 *
 * type Paths = WithRelationPathsFromSchema<[typeof post]>;
 * // => {
 * //   readonly [RELATION_PATHS]:
 * //     | Record<'posts', 'comments' | 'meta.reviewers'>
 * //     | Record<'comments', never>
 * //     | Record<'users', never>;
 * // }
 * // 1. Every bucket of the schema gets one record. Its value is the union
 * //    of that bucket's list relation paths.
 * // 2. `posts`: the two lists of the drawing. `author` is not among them.
 * // 3. `comments` and `users` have no list relation. Their union is empty,
 * //    which TypeScript writes as `never`: there is no path to pass.
 */
type WithRelationPathsFromSchema<in out S> = {
  readonly [RELATION_PATHS]: KeyRecords<ListRelationPathsByBucket<S>>;
};

/**
 * Every relation of each bucket, with the bucket it leads to. It is what
 * the type of a linked entity is worked out from (`LinkedEntityOf`), and
 * the fields of an entity without its lists (`EntityFieldsOf`).
 *
 * ```text
 * the schema  -->  the links  -->  the paths
 * ```
 *
 * 1. This type holds the middle part: the links, read from the schema. The
 *    list relation paths are derived from them. The drawing at
 *    `WithRelationPathsFromSchema` follows one schema through all three.
 * 2. It is the tag `WithRelationLinks` attaches, for the links of the
 *    schema `S`: per bucket, the tree of its relations.
 * 3. The links are held as a copy, entry by entry (`[Name in keyof …]`).
 *    The copy is the same type as the links map. It is there for cost
 *    alone: with the map held directly, a linked read of a bucket not read
 *    before costs more for every bucket the schema has.
 * 4. `in out S`: as at `WithRelationPathsFromSchema`.
 *
 * Type parameters:
 * - `S`: the root schema the adapter is created with
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string };
 * type Post = {
 *   id: string;
 *   title: string;
 *   author: User;
 *   comments: Comment[];
 *   meta: { reviewers: User[] };
 * };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments');
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: [comment],
 *   meta: { reviewers: [user] }
 * });
 *
 * type Links = WithRelationLinksFromSchema<[typeof post]>;
 * // => {
 * //   readonly [RELATION_LINKS]: {
 * //     posts: {
 * //       author: RelationLink<'entity', 'users'>;
 * //       comments: RelationLink<'entityList', 'comments'>;
 * //       meta: { reviewers: RelationLink<'entityList', 'users'> };
 * //     };
 * //     comments: {};
 * //     users: {};
 * //   };
 * // }
 * // 1. Every bucket of the schema gets one entry: the tree of its
 * //    relations, each at the field it was declared at.
 * // 2. `author` holds one entity (`entity`); `comments` and `reviewers`
 * //    hold a list of them (`entityList`). Each names the bucket it leads
 * //    to.
 * // 3. `comments` and `users` declare no relation, so their tree is
 * //    empty.
 */
type WithRelationLinksFromSchema<in out S> = {
  readonly [RELATION_LINKS]: {
    [Name in keyof RelationLinksByBucket<S>]: RelationLinksByBucket<S>[Name];
  };
};

/**
 * The buckets of a literal schema, as the adapter types them: one key per
 * bucket the schema reaches, holding the entity as it is stored.
 *
 * 1. The buckets of the schema are the only keys. A bucket name the schema
 *    does not have is refused by every call that takes one: `crud`,
 *    `query`, `relationOps` and the selectors.
 * 2. An entity is held as it is stored: a relation is the id it points at,
 *    or a list of ids.
 * 3. Two tags ride along with the keys: the list relation paths of each
 *    bucket, and every relation with the bucket it leads to.
 * 4. It is for the literal notation. On a builder schema it has no key.
 *
 * Type parameters:
 * - `S`: the root schema the adapter is created with
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', { author: user });
 *
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 * // => {
 * //   posts: { id: string; title: string; author: string };
 * //   users: { id: string; name: string };
 * // }
 * // and the two tags of point 3
 *
 * const { graph } = createGraphAdapter({
 *   store: createStore(),
 *   schema: [post]
 * });
 * graph.query.bucket('drafts');
 * // does not compile: 'drafts' is not a bucket of the schema
 */
export type GraphBucketMapFromSchema<S> = EntityBucketMapFromSchema<S> &
  WithRelationPathsFromSchema<S> &
  WithRelationLinksFromSchema<S>;

/**
 * What `query.result()` holds for a schema-bound adapter: the normalized form
 * of the data the root schema describes.
 */
export type GraphResultFromSchema<S> = NormalizedResult<ExtractInputType<S>, S>;

/**
 * What an ingest of a bound adapter hands back: the normalized payload it
 * stored, together with the atom of the adapter's result.
 *
 * 1. The payload's own `result` is a snapshot: it is what this call stored.
 * 2. `resultAtom` is the atom of the result that was ingested last. It is the
 *    same atom as `graph.selectors.resultAtom`, so it keeps following later
 *    ingests, and a component can read the ids through it.
 *
 * @example
 * const loaded = adapter.ingest([post]);
 * if (loaded) {
 *   const { result, resultAtom } = loaded;
 *   // result                => ['p1'], and stays ['p1']
 *   // store.get(resultAtom) => ['p1'] now, the next ingest's result afterwards
 * }
 */
export type IngestedPayload<TPayload, TResult> = TPayload & {
  resultAtom: Atom<TResult | undefined>;
};

export type SchemaBoundGraphAdapterInput<S extends SchemaNode> = {
  store: AdapterStore;
  schema: S;
};

export type SchemaBoundGraphAdapter<S extends SchemaNode> = {
  schema: S;
  graph: GraphAdapterHandle<
    GraphBucketMapFromSchema<S>,
    GraphResultFromSchema<S>
  >;
  normalize: (
    input: ExtractInputType<S>
  ) => NormalizedData<ExtractInputType<S>, S> | undefined;
  denormalize: (
    input: NormalizedResult<ExtractInputType<S>, S>,
    entities: NormalizedEntities<S>
  ) => ExtractInputType<S> | undefined;
  ingestPayload: (
    payload: NormalizedData<ExtractInputType<S>, S>
  ) =>
    | IngestedPayload<
        NormalizedData<ExtractInputType<S>, S>,
        GraphResultFromSchema<S>
      >
    | undefined;
  ingest: (
    input: ExtractInputType<S>
  ) =>
    | IngestedPayload<
        NormalizedData<ExtractInputType<S>, S>,
        GraphResultFromSchema<S>
      >
    | undefined;
};

/**
 * Compose normalizer + graph adapter around one root schema.
 *
 * The root schema, and every schema it references, decide which fields of an
 * entity are relations. See `../common/schema-relations`.
 */
export function createSchemaBoundGraphAdapter<S extends SchemaNode>(
  input: SchemaBoundGraphAdapterInput<S>
): SchemaBoundGraphAdapter<S> {
  type TBuckets = GraphBucketMapFromSchema<S>;
  type TResult = GraphResultFromSchema<S>;

  const roots = [input.schema];
  const relationResolver = createRelationResolver(roots);

  const { graph, ingestPayload } = buildGraphAdapterWithIngest<
    TBuckets,
    TResult
  >({
    store: input.store,
    relationResolver
  });

  const normalizeWithSchema = (value: ExtractInputType<S>) => {
    return normalize(value, input.schema);
  };

  const denormalizeWithSchema = (
    value: NormalizedResult<ExtractInputType<S>, S>,
    entities: NormalizedEntities<S>
  ): ExtractInputType<S> | undefined => {
    return denormalize(value, input.schema, entities);
  };

  const ingest = (
    value: ExtractInputType<S>
  ):
    | IngestedPayload<NormalizedData<ExtractInputType<S>, S>, TResult>
    | undefined => {
    const payload = normalizeWithSchema(value);

    // `normalize` has reported the error. Nothing is stored.
    if (payload === undefined) {
      return undefined;
    }

    return ingestPayload(payload);
  };

  return {
    schema: input.schema,
    graph,
    normalize: normalizeWithSchema,
    denormalize: denormalizeWithSchema,
    ingestPayload,
    ingest
  };
}
