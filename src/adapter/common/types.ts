import type { Atom, createStore } from 'jotai/vanilla';
import type { RelationLink } from '../../normalizer';
import type { PlanKind } from '../../normalizer/schema-plan';
import type {
  KeyRecords,
  KeysOfUnion,
  Projected,
  Swap,
  ValueOfKey,
  WithoutLeaves
} from '../../utils/type-utils';

export type AdapterStore = Pick<
  ReturnType<typeof createStore>,
  'get' | 'set' | 'sub'
>;

/**
 * Type-level tag for a bucket map that states its list relation paths.
 *
 * The key is a symbol so that it never shows up as a bucket: bucket keys are
 * the map's STRING keys (`BucketKey`). The symbol is only declared, never
 * created; a bucket map is a type and has no runtime value to put it on.
 *
 * Why a symbol here, when `INPUT_TYPE_ANCHOR` on a schema is a plain optional
 * field:
 * - An optional field cannot tell a tagged map from an untagged one. Every
 *   bucket map would match `WithRelationPaths`, and the string-keyed map the
 *   runtime is typed with would lose its relation paths (`never`).
 * - A required field would be one of the map's string keys, so it would
 *   count as a bucket: `bucket('RELATION_PATHS_ANCHOR')` would be accepted,
 *   with the paths map as its "entity record".
 * - The cost of the symbol is that its identity is part of the exported
 *   declarations.
 */
export declare const RELATION_PATHS: unique symbol;

/**
 * Attaches list relation paths to a bucket map: `TPaths` maps a bucket key to
 * the union of that bucket's list relation paths.
 *
 *   type Buckets = { posts: Post } & WithRelationPaths<{ posts: 'comments' }>;
 *
 * The adapters build their bucket maps this way, from the schema they are
 * bound to, so the types claim exactly what the runtime enforces.
 *
 * The paths are kept as records, one per bucket (`KeyRecords`), and not as
 * the object that is passed in. The functions that take a bucket and one
 * of its paths (`appendIds<K>`, `relationIdListAtom<K>`) ask for the paths
 * of a bucket that is not known yet. Read from the object, whatever stands
 * in its body would run again in every one of them. See "Key records" in
 * `utils/type-utils`.
 *
 *   // passed in: { posts: 'comments'; users: never }
 *   // kept:      Record<'posts', 'comments'> | Record<'users', never>
 */
export type WithRelationPaths<TPaths> = {
  readonly [RELATION_PATHS]: KeyRecords<TPaths>;
};

/**
 * The list relation paths of one bucket.
 *
 * - Bucket map tagged with `WithRelationPaths` (what an adapter gets from its
 *   schema): exactly the paths the schema declares for that bucket; `never`
 *   for a bucket the schema does not describe.
 * - Untagged bucket map: any `string`. This is the string-keyed map the
 *   runtime itself is typed with; which paths are relations is decided there
 *   by the schema at runtime, never read off an entity's field types.
 *
 * The paths of the bucket are looked up in the records the tag keeps
 * (`ValueOfKey`); see `WithRelationPaths`. A bucket that no record names
 * has no path.
 */
export type BucketRelationPath<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets>
> =
  TBuckets extends { readonly [RELATION_PATHS]: infer TPathRecords }
    ? K extends KeysOfUnion<TPathRecords>
      ? Extract<ValueOfKey<TPathRecords, K>, string>
      : never
    : string;

export type EntityRecord = Record<string, unknown>;

/**
 * The links of one bucket, out of the links a bucket map states for
 * all of its buckets.
 *
 * Why the links are taken by the key (`K extends keyof TLinks`):
 * A key can be a union of buckets. Asked by the key, each bucket gives
 * its own tree. Asked with `ValueOfKey`, the trees of the buckets are
 * joined into one, a tree without fields takes the others with it, and
 * a list relation then stays among the fields. Nothing reports it.
 *
 * 1. A bucket the links do not name has none (`never`).
 * 2. A key that is a union of buckets gives a union of trees, one for
 *    each bucket.
 *
 * @example
 * type Links = {
 *   posts: { comments: RelationLink<'entityList', 'comments'> };
 *   comments: {};
 * };
 *
 * type OfPosts = LinksOfBucket<Links, 'posts'>;
 * // => { comments: RelationLink<'entityList', 'comments'> }
 *
 * type OfDrafts = LinksOfBucket<Links, 'drafts'>;
 * // => never
 *
 * @template TLinks The links of every bucket, by the name of the bucket.
 * @template K The name of the bucket.
 * @returns The tree of links of that bucket.
 */
type LinksOfBucket<TLinks, K> = K extends keyof TLinks ? TLinks[K] : never;

/**
 * The fields of an entity, read along the tree of its links: without
 * the fields that hold a list relation.
 *
 * 1. A tree whose fields are not known names no field: the entity type
 *    as it is.
 * 2. Otherwise the entity type without the fields where the tree has an
 *    `entityList` link (`WithoutLeaves`).
 *    A list relation inside a list of plain objects stays.
 *
 * @example
 * type StoredPost = {
 *   id: string;
 *   author: string;
 *   comments: string[];
 *   meta: { note: string; editors: string[] };
 * };
 * type Links = {
 *   author: RelationLink<'entity', 'users'>;
 *   comments: RelationLink<'entityList', 'comments'>;
 *   meta: { editors: RelationLink<'entityList', 'users'> };
 * };
 *
 * type Fields = FieldsByLinks<StoredPost, Links>;
 * // => { id: string; author: string; meta: { note: string } }
 * // `comments` and `meta.editors` hold a list relation and are left
 * // out. `author` holds one entity and stays.
 *
 * @template TObject The entity type as it is stored.
 * @template TFields The tree of links of the bucket, or a union of
 *   trees.
 * @returns The entity type without its list relations.
 */
type FieldsByLinks<TObject, TFields> =
  string extends KeysOfUnion<TFields>
    ? TObject
    : WithoutLeaves<
        TObject,
        TFields,
        RelationLink,
        RelationLink<typeof PlanKind.ENTITY_LIST>
      >;

/**
 * The fields of an entity of one bucket: its record without its list
 * relations.
 *
 * 1. Bucket map that states its relation links (what an adapter gets
 *    from its schema): the entity type without the fields that hold a
 *    list relation (`FieldsByLinks`).
 * 2. Bucket map that does not: the entity type as it is.
 *    Which fields are lists is then known at runtime only.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string };
 * type Post = {
 *   id: string;
 *   title: string;
 *   author: User;
 *   comments: Comment[];
 * };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments');
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: [comment]
 * });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * type PostFields = EntityFieldsOf<Buckets, 'posts'>;
 * // => { id: string; title: string; author: string }
 * // `comments` is a list relation and is left out. `author` stays, as
 * // the id of its user.
 *
 * @template TBuckets The bucket map of the adapter.
 * @template K The name of the bucket.
 * @returns The entity type of the bucket without its list relations.
 */
export type EntityFieldsOf<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets>
> =
  TBuckets extends WithRelationLinks<infer TLinks>
    ? FieldsByLinks<TBuckets[K], LinksOfBucket<TLinks, K>>
    : TBuckets[K];

/**
 * Type-level tag for a bucket map that states the relation links of its
 * buckets. A symbol, for the reasons given at `RELATION_PATHS`.
 */
export declare const RELATION_LINKS: unique symbol;

/**
 * Attaches relation links to a bucket map: `TLinks` maps a bucket key to the
 * tree of the relations of that bucket's entities
 * (`TreeFields<RelationLink>`).
 *
 * @example
 * type Buckets = { posts: StoredPost; users: User } & WithRelationLinks<{
 *   posts: { author: { kind: 'entity'; target: 'users' } };
 *   users: {};
 * }>;
 */
export type WithRelationLinks<TLinks> = {
  readonly [RELATION_LINKS]: TLinks;
};

/**
 * The atom of a linked entity of one bucket.
 *
 * 1. It is the type of what `linkedEntityAtom(bucket, id)` hands out, and of
 *    what stands in a relation field of a linked entity. The two are one
 *    type.
 * 2. It is the name for what a component is passed: the prop of a row that
 *    is handed the atom of a comment.
 * 3. For a bucket without relations it is an atom of the entity type as it
 *    is declared. No name of its own is needed there.
 *
 * @example
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * type CommentAtom = LinkedAtomOf<Buckets, 'comments'>;
 * // => Atom<{ id: string; body: string;
 * //           author: Atom<User | undefined> } | undefined>
 *
 * type UserAtom = LinkedAtomOf<Buckets, 'users'>;
 * // => Atom<User | undefined>: a user has no relations
 */
export type LinkedAtomOf<
  TBuckets extends EntityBucketMap,
  TTarget extends string
> = Atom<LinkedEntityOf<TBuckets, TTarget> | undefined>;

// ---------------------------------------------------------------------
// The linked entity
//
// The linked entity is the stored entity, projected with the relations
// of its bucket (`Projected` in `utils/type-utils`). It takes two steps:
//
// 1. The tree of links (`Tree<RelationLink>`) is made a tree of swaps of
//    the same shape (`SwapsOfLinks`): every link is exchanged for its
//    swap, which names the entry of `RelationEntries` its relation is
//    exchanged for (`SwapOfLink`).
// 2. The stored type is projected with that tree and the entries its
//    swaps name (`Projected`, `RelationEntries`).
//
// Step 1 goes through the tree of links. Step 2 goes through the stored
// type and the tree of swaps together, and is written in
// `utils/type-utils`.
//
// What each part is made from:
//
//   the links of the bucket  -->  the tree of swaps  --+
//                                                      |
//   the bucket map           -->  the entries        --+-->  the linked
//                                                      |     entity
//   the stored entity        --------------------------+
//
// 1. The bucket map goes into the entries alone (`RelationEntries`).
//    A swap holds a link, which is two names, and no type that is worked
//    out from the bucket map.
// 2. So the tree of swaps is made from the links alone, and it is handed
//    through the projection without the bucket map in it.
//    Reading a field of a linked entity does not work the bucket map
//    out again.
// ---------------------------------------------------------------------

/**
 * What the swaps name (`SwapOfLink`): for each kind of relation in the
 * plan (`PlanKind`) and each bucket, what a relation of that kind to
 * that bucket is exchanged for.
 *
 * ```text
 *               users                    comments
 * entity        the atom of a user       the atom of a comment
 * entityList    one atom, of a list      one atom, of a list
 *               of atoms of users        of atoms of comments
 * ```
 *
 * Why the bucket map goes in here, and nowhere else:
 * A swap names its entry here and never holds it. With the atom held in
 * each swap, the bucket map is part of every swap of the tree. In the
 * builder notation, reading one field of a linked entity then costs
 * more for every bucket the schema has, where the linked entities have
 * relations of their own.
 *
 * 1. `entity`: the atom of the target (`LinkedAtomOf`).
 *    An `entity` link uses it, and so does each id of an `entityList`
 *    link inside a list (`EntityListSwap`).
 * 2. `entityList`: one atom for the list.
 *    Its value is the list of the atoms of the targets, or `undefined`
 *    once the entity no longer keeps that list.
 * 3. It is one table for all buckets of the map.
 *    It is made for the bucket map, and not again for each field that is
 *    read. An entry of it is read when a swap names that entry.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string; author: User };
 * type Post = { id: string; author: User; comments: Comment[] };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments', { author: user });
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: [comment]
 * });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * type Entries = RelationEntries<Buckets>;
 * // => {
 * //   entity: {
 * //     posts: LinkedAtomOf<Buckets, 'posts'>;
 * //     comments: LinkedAtomOf<Buckets, 'comments'>;
 * //     users: LinkedAtomOf<Buckets, 'users'>;
 * //   };
 * //   entityList: {
 * //     posts: Atom<LinkedAtomOf<Buckets, 'posts'>[] | undefined>;
 * //     comments: Atom<LinkedAtomOf<Buckets, 'comments'>[] | undefined>;
 * //     users: Atom<LinkedAtomOf<Buckets, 'users'>[] | undefined>;
 * //   };
 * // }
 * // 1. `entity.users`: what `author` of a post is exchanged for, and
 * //    `author` of a comment.
 * //    It is the atom of a user.
 * // 2. `entityList.comments`: what `comments` of a post is
 * //    exchanged for.
 * //    It is one atom, of a list of atoms of comments.
 * // 3. `entity.posts`, `entityList.posts`: every bucket has an entry of
 * //    each kind, also `posts`, which no relation of this schema
 * //    leads to.
 * //    These two, `entity.comments` and `entityList.users` are not
 * //    read: no relation names them.
 *
 * @template TBuckets The bucket map of the adapter.
 * @returns The entries, by kind and then by bucket.
 */
type RelationEntries<TBuckets extends EntityBucketMap> = {
  [PlanKind.ENTITY]: { [K in BucketKey<TBuckets>]: LinkedAtomOf<TBuckets, K> };
  [PlanKind.ENTITY_LIST]: {
    [K in BucketKey<TBuckets>]: Atom<LinkedAtomOf<TBuckets, K>[] | undefined>;
  };
};

/**
 * The swap of an `entityList` link, by the kind its ids are kept as
 * (`TListKind`).
 *
 * 1. `entityList`: a slice of its own.
 *    The list of ids is exchanged for one atom (kind `entityList`
 *    in `RelationEntries`).
 * 2. `plainList`, below a list: the ids are kept in a plain list, not as
 *    a slice of their own.
 *    Each id is exchanged as an `entity` link would be: the swap is a
 *    list, with a swap for each id (kind `entity`).
 * 3. `TListKind` is a kind of the plan, the word the plan has for how a
 *    list is kept.
 *    No second word for "inside a list" is needed.
 *
 * @example
 * // A list relation of the entity itself: one swap for the list.
 * type Direct = EntityListSwap<'users', 'entityList'>;
 * // => Swap<readonly unknown[], RelationLink<'entityList', 'users'>>
 *
 * // The same relation below a list: a list, with a swap for each id.
 * type BelowList = EntityListSwap<'users', 'plainList'>;
 * // => Swap<string, RelationLink<'entity', 'users'>>[]
 *
 * @template TTarget The bucket the list relation leads to: `'users'`.
 * @template TListKind How the ids of the relation are kept: `entityList`
 *   for a list relation of the entity itself, `plainList` for one below
 *   a list.
 * @returns One swap for the list, or a list with a swap for each id.
 */
type EntityListSwap<
  TTarget extends string,
  TListKind
> = TListKind extends typeof PlanKind.ENTITY_LIST
  ? Swap<readonly unknown[], RelationLink<typeof PlanKind.ENTITY_LIST, TTarget>>
  : Swap<string, RelationLink<typeof PlanKind.ENTITY, TTarget>>[];

/**
 * An `entityList` link: its swap (`EntityListSwap`).
 *
 * 1. It takes the target out of the link and hands it on, with the kind
 *    the ids are kept as.
 * 2. A link of another kind gives `never`.
 *    `SwapOfLink` asks for `entity` before it comes here.
 *
 * @example
 * type OfComments = SwapOfListLink<
 *   RelationLink<'entityList', 'comments'>,
 *   'entityList'
 * >;
 * // => Swap<readonly unknown[], RelationLink<'entityList', 'comments'>>
 *
 * @template TLink The link of one list relation:
 *   `RelationLink<'entityList', 'comments'>`.
 * @template TListKind How the ids of the relation are kept: `entityList`
 *   for a list relation of the entity itself, `plainList` for one below
 *   a list.
 * @returns The swap of the link. `never` for a link of another kind.
 */
type SwapOfListLink<TLink extends RelationLink, TListKind> =
  TLink extends RelationLink<typeof PlanKind.ENTITY_LIST, infer TTarget>
    ? EntityListSwap<TTarget, TListKind>
    : never;

/**
 * What one link exchanges (`Swap`). The swap holds a link: its entry in
 * `RelationEntries` is the one of that link's kind and target.
 *
 * 1. `entity`: the id is exchanged for the atom of the target (kind
 *    `entity`).
 * 2. `entityList`: the list of ids is exchanged (kind `entityList`);
 *    below a list each id is, as in 1.
 *    See `EntityListSwap`.
 * 3. What the stored type allows besides the relation (`undefined` of an
 *    optional field, `null`) stays.
 *    That is said by `Swap`.
 * 4. An `entity` link is held as it is (`Swap<string, TLink>`): a link
 *    already is the kind and the target an entry is found by.
 *
 * @example
 * type OfAuthor = SwapOfLink<RelationLink<'entity', 'users'>, 'entityList'>;
 * // => Swap<string, RelationLink<'entity', 'users'>>
 *
 * type OfComments = SwapOfLink<
 *   RelationLink<'entityList', 'comments'>,
 *   'entityList'
 * >;
 * // => Swap<readonly unknown[], RelationLink<'entityList', 'comments'>>
 *
 * // Below a list.
 * type OfReviewers = SwapOfLink<
 *   RelationLink<'entityList', 'users'>,
 *   'plainList'
 * >;
 * // => Swap<string, RelationLink<'entity', 'users'>>[]
 *
 * @template TLink The link of one relation:
 *   `RelationLink<'entity', 'users'>`.
 * @template TListKind How the ids of an `entityList` link are kept:
 *   `entityList` for a list relation of the entity itself, `plainList`
 *   for one below a list.
 * @returns The swap of the link.
 */
type SwapOfLink<TLink extends RelationLink, TListKind> =
  TLink extends RelationLink<typeof PlanKind.ENTITY>
    ? Swap<string, TLink>
    : SwapOfListLink<TLink, TListKind>;

/**
 * The fields of an object of the tree of links, each with its swaps.
 *
 * 1. The result has the fields of the object, under the same names.
 *    So the projection finds the swaps of a field by the name of the
 *    field (`ProjectedField` in `utils/type-utils`).
 * 2. The swaps of a field are made when that field is read.
 *    No swap is made for a relation nobody reads.
 *
 * @example
 * type OfMeta = SwapsOfFields<
 *   {
 *     owner: RelationLink<'entity', 'users'>;
 *     editors: RelationLink<'entityList', 'users'>;
 *   },
 *   'entityList'
 * >;
 * // => {
 * //   owner: Swap<string, RelationLink<'entity', 'users'>>;
 * //   editors: Swap<readonly unknown[], RelationLink<'entityList', 'users'>>;
 * // }
 *
 * @template TLinks An object of the tree of links: each field holds a
 *   link, a list, or an object.
 * @template TListKind How the ids of an `entityList` link in this object
 *   are kept: `entityList`, or `plainList` when the object is below a
 *   list.
 * @returns An object with the same fields, each holding its swaps.
 */
type SwapsOfFields<TLinks, TListKind> = {
  [K in keyof TLinks]: SwapsOfLinks<TLinks[K], TListKind>;
};

/**
 * A branch of the tree of links: a list, or an object (`SwapsOfFields`).
 *
 * 1. A list stays a list, with the swaps of its element in it.
 *    So the tree of swaps has a list where the stored type has one, and
 *    the projection reads the two together (`ProjectedBranch`
 *    in `utils/type-utils`).
 * 2. Below a list an `entityList` link is kept as a `plainList`.
 *    The kind is handed down from here, so nothing further down has to
 *    ask where it stands.
 *
 * @example
 * // reviews: { reviewers: User[] }[]
 * type OfReviews = SwapsOfBranch<
 *   { reviewers: RelationLink<'entityList', 'users'> }[],
 *   'entityList'
 * >;
 * // => { reviewers: Swap<string, RelationLink<'entity', 'users'>>[] }[]
 * // 1. `{ … }[]`: the list of the tree is a list of the result.
 * // 2. `reviewers: Swap<string, …>[]`: the field stands below that
 * //    list, so its swap is a list, with a swap for each id.
 * //    The link says `'entity'` now, where the tree
 * //    said `'entityList'`.
 *
 * @template TLinks A list or an object of the tree of links.
 * @template TListKind How the ids of an `entityList` link are kept when
 *   the branch is an object. For a list it is not read: below a list
 *   the kind is `plainList`.
 * @returns A list or an object of swaps, of the same shape.
 */
type SwapsOfBranch<TLinks, TListKind> =
  TLinks extends readonly (infer TElementLinks)[]
    ? SwapsOfLinks<TElementLinks, typeof PlanKind.PLAIN_LIST>[]
    : SwapsOfFields<TLinks, TListKind>;

/**
 * The tree of swaps of a tree of links: the same shape, with every link
 * exchanged for its swap (`SwapOfLink`).
 *
 * 1. The tree keeps its shape: a swap stands where its link stood.
 * 2. Below a list an `entityList` link is the exception: its swap is a
 *    list, with a swap for each id (`EntityListSwap`).
 * 3. A union of trees is several trees.
 *    Each is made by itself.
 * 4. The tree is made from the links alone.
 *    The bucket map does not go into it: a swap names its entry, and the
 *    entry is in `RelationEntries`.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; text: string };
 * type Post = {
 *   id: string;
 *   title: string;
 *   author: User;
 *   comments: Comment[];
 *   meta: { owner: User; words: number };
 * };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments');
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: [comment],
 *   meta: { owner: user }
 * });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * type UserAtom = LinkedAtomOf<Buckets, 'users'>;
 * type CommentAtom = LinkedAtomOf<Buckets, 'comments'>;
 * type CommentsAtom = Atom<CommentAtom[] | undefined>;
 *
 * // Step 1. The tree of `posts`:
 * // { author: RelationLink<'entity', 'users'>;
 * //   comments: RelationLink<'entityList', 'comments'>;
 * //   meta: { owner: RelationLink<'entity', 'users'> } }
 * //
 * // Its tree of swaps. A swap holds its link, and the link names the
 * // entry in `RelationEntries` by kind and target: entity/users is
 * // UserAtom, entityList/comments is CommentsAtom.
 * // { author: Swap<string, RelationLink<'entity', 'users'>>;
 * //   comments: Swap<readonly unknown[],
 * //                  RelationLink<'entityList', 'comments'>>;
 * //   meta: { owner: Swap<string, RelationLink<'entity', 'users'>> } }
 *
 * // Step 2. The stored post, projected with that tree and the entries.
 * // A line the tree has a swap for is exchanged, and every other line
 * // stays:
 * //
 * //   the stored post        LinkedPost
 * //   {                      {
 * //     id: string;            id: string;
 * //     title: string;         title: string;
 * //     author: string;        author: UserAtom;
 * //     comments: string[];    comments: CommentsAtom;
 * //     meta: {                meta: {
 * //       owner: string;         owner: UserAtom;
 * //       words: number;         words: number;
 * //     };                     };
 * //   }                      }
 * type LinkedPost = LinkedEntityOf<Buckets, 'posts'>;
 *
 * @example
 * // A list in the tree, twice.
 * type Product = { id: string; label: string };
 * type Post = { id: string; cells: { product: Product }[][] };
 *
 * const product = schema<Product>().entity('products');
 * const post = schema<Post>().entity('posts', { cells: [[{ product }]] });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * // The tree of `posts`: { cells: { product: link }[][] }. Its tree of
 * // swaps has the same shape: { cells: { product: swap }[][] }.
 * type LinkedPost = LinkedEntityOf<Buckets, 'posts'>;
 * // => { id: string; cells: { product: Atom<Product | undefined> }[][] }
 *
 * @example
 * // An entity list inside a list: its swap is a list, with a swap for
 * // each id.
 * type User = { id: string; name: string };
 * type Post = { id: string; reviews: { reviewers: User[] }[] };
 *
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', {
 *   reviews: [{ reviewers: [user] }]
 * });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * // The tree of links:
 * // { reviews: { reviewers: RelationLink<'entityList', 'users'> }[] }
 * // Its tree of swaps, with `swap` for
 * // Swap<string, RelationLink<'entity', 'users'>>:
 * // { reviews: { reviewers: swap[] }[] }
 * type LinkedPost = LinkedEntityOf<Buckets, 'posts'>;
 * // => { id: string; reviews: { reviewers: Atom<User | undefined>[] }[] }
 *
 * @template TLinks The tree of links of one bucket, or a union of trees.
 * @template TListKind How the ids of an `entityList` link are kept:
 *   `entityList` for a list relation of the entity itself, `plainList`
 *   for one below a list.
 * @returns The tree of swaps, of the same shape.
 */
type SwapsOfLinks<TLinks, TListKind> = TLinks extends RelationLink
  ? SwapOfLink<TLinks, TListKind>
  : SwapsOfBranch<TLinks, TListKind>;

/**
 * The linked entity of one bucket, from the tree of relations of that
 * bucket.
 *
 * 1. A tree without fields: the entity type as it is.
 * 2. A tree whose fields are not known: a plain record.
 * 3. Otherwise the entity type, linked field by field: projected with
 *    the tree of swaps of the bucket (`SwapsOfLinks`) and the entries
 *    of the map (`RelationEntries`).
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', { author: user });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * // The tree of `users` has no field.
 * type LinkedUser = LinkedEntityOf<Buckets, 'users'>;
 * // => User
 *
 * // A schema that is only known as some schema: no tree is known.
 * type LinkedOfSome = LinkedEntityOf<
 *   GraphBucketMapFromSchema<SchemaNode>,
 *   'posts'
 * >;
 * // => Record<string, unknown>
 *
 * @template TBuckets The bucket map of the adapter.
 * @template K The name of the bucket.
 * @template TFields The tree of links of the bucket, or a union of
 *   trees: one for each schema type the bucket was reached through (the
 *   same entity before and after a `define`).
 * @returns The linked entity type of the bucket.
 */
type LinkedByLinks<
  TBuckets extends EntityBucketMap,
  K extends string,
  TFields
> = [KeysOfUnion<TFields>] extends [never]
  ? TBuckets[K]
  : string extends KeysOfUnion<TFields>
    ? EntityRecord
    : Projected<
        TBuckets[K],
        SwapsOfLinks<TFields, typeof PlanKind.ENTITY_LIST>,
        RelationEntries<TBuckets>
      >;

/**
 * The linked entity of one bucket: the stored entity with every relation
 * exchanged for an atom.
 *
 * 1. Bucket map that states its relation links (what an adapter gets from
 *    its schema): the entity type of the bucket, with each relation as the
 *    atom of the linked entity of its target bucket.
 * 2. The target is found by its bucket. So an entity has one linked type,
 *    whichever way it is reached, also through a circle.
 * 3. A bucket without relations: its entity type as it is.
 * 4. Bucket map that states no links, or links that are not known: a plain
 *    record. Which fields are relations is then known at runtime only.
 * 5. `K` is any string, not only a key of the map: a relation names its
 *    target by a bucket name, and the type of that target is asked for
 *    with the very same name. So the atom in a relation field and the atom
 *    asked for directly have one type, and the compiler sees that without
 *    working either of them out.
 *
 * @example
 * // posts: { id: string; title: string; author: string; comments: string[] }
 * // tree of posts: author (entity -> users),
 * //                comments (entityList -> comments)
 * type LinkedPost = LinkedEntityOf<Buckets, 'posts'>;
 * // => { id: string; title: string;
 * //      author: Atom<LinkedUser | undefined>;
 * //      comments: Atom<Atom<LinkedComment | undefined>[] | undefined> }
 */
export type LinkedEntityOf<
  TBuckets extends EntityBucketMap,
  K extends string
> =
  TBuckets extends WithRelationLinks<infer TLinks>
    ? K extends keyof TLinks
      ? LinkedByLinks<TBuckets, K, TLinks[K]>
      : TBuckets[K]
    : EntityRecord;

export type EntityBucketMap = Record<string, EntityRecord>;

export type BucketKey<TBuckets extends EntityBucketMap> = Extract<
  keyof TBuckets,
  string
>;

/**
 * What ingest requires of a payload at compile time: an object of buckets and
 * a result. Nothing more.
 *
 * Ingest does not trust the payload beyond that. Every bucket and every entity
 * is checked with a guard before it is stored, and anything that is not an
 * entity record is skipped. Declaring the input this loosely is what lets the
 * payload of a literal schema (`NormalizedData<I, S>`) and the payload of a
 * builder schema (`BuilderPayload`) both be passed in as they are.
 */
export type IngestPayload = {
  entities: object;
  result: unknown;
};

export const RelationOpKind = {
  PATCH: 'patch',
  APPEND: 'append',
  PREPEND: 'prepend',
  REMOVE: 'remove',
  REPLACE: 'replace'
} as const;

type RelationOpsPatchByDiff = {
  kind?: typeof RelationOpKind.PATCH;
  add?: readonly string[];
  remove?: readonly string[];
};

type RelationOpsPatchByIds = {
  kind:
    | typeof RelationOpKind.APPEND
    | typeof RelationOpKind.PREPEND
    | typeof RelationOpKind.REMOVE
    | typeof RelationOpKind.REPLACE;
  ids: readonly string[];
};

/**
 * Patch instructions for a normalized relation-id array.
 *
 * Execution order is fixed:
 * 1) Remove phase
 *    - Remove every id listed in `remove`.
 *    - Retained ids keep their original order.
 * 2) Add phase
 *    - Append ids from `add` in the given order.
 *    - Only ids not already present are appended (dedupe).
 *
 * Guarantees:
 * - No duplicates in final array.
 * - No holes.
 * - Stable retained order.
 * - If an id is in both `remove` and `add`, it is re-added at the tail.
 *
 * Neutral behavior:
 * - The merge engine is policy-neutral.
 * - Caller encodes intent by shaping `add`/`remove`.
 *
 * Common patterns:
 * - Append one id:
 *   { add: ['c9'] }
 *
 * - Remove one id:
 *   { remove: ['c2'] }
 *
 * - Replace full list:
 *   { remove: existingIds, add: nextIds }
 *
 * - Insert at head (prepend):
 *   // existingIds = ['a', 'b']
 *   { remove: existingIds, add: ['c', ...existingIds] }
 *   // result => ['c', 'a', 'b']
 */
export type RelationOpsPatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  relationPath: string;
} & (RelationOpsPatchByDiff | RelationOpsPatchByIds);

export type EntityMergePatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  partial: Partial<TBuckets[K]> & EntityRecord;
};

export type DeleteEntityPatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
};
