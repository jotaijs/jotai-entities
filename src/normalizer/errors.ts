/**
 * The errors of data.
 *
 * 1. A check that finds data it cannot accept throws an `EntitiesError`,
 *    where it has always thrown. The check hands over the facts, and the
 *    message is built from them here (`describeError`).
 * 2. No such error leaves the library. Every public operation on data
 *    hands its work to `runOperation`, which holds the one `try`/`catch`:
 *    the error is reported on the console, and the operation returns
 *    `undefined`.
 * 3. Nothing here is part of the package's entries. What happens on an
 *    error of data is decided here, not by an app.
 * 4. An error in how a schema is set up (`define`, the builder) is not one
 *    of these. It is a plain `Error` and is thrown to the caller.
 *
 * @example
 * type User = { id: string; name: string };
 *
 * const user = schema<User>().entity('users');
 * const data = JSON.parse('{ "id": 7, "name": "Cy" }');
 *
 * const normalizedUser = normalize(data, user);
 * // 1. The check of the id throws an `EntitiesError` with the code
 * //    'idNotValid'.
 * // 2. `runOperation` catches it and hands it to the report.
 * // 3. The report is written to the console.
 * // 4. normalizedUser => undefined
 */

import type { EntityFields, EntityId } from './types';

// ============================================================================
// The codes.
// ============================================================================

/**
 * The codes of errors in a value that was handed in. The check sees the
 * value, not where it came from: a typed call cannot reach most of them,
 * parsed JSON can reach all of them.
 */
export const InputErrorCode = {
  /**
   * Where an entity belongs, the id is not a string with content.
   *
   * 1. Reported for `normalize`, `ingest`, `ingestPayload`, `crud` and
   *    `relationOps`.
   * 2. `found` says what stood there: the kind of the value (`'number'`,
   *    or `'undefined'` for an object without an `id`), or
   *    `'an empty string'`.
   * 3. `entity` is what stood where the entity belongs. A call that names
   *    only an id, like `crud.read`, has none.
   *
   * @example
   * type User = { id: string; name: string };
   *
   * const user = schema<User>().entity('users');
   * const data = JSON.parse('{ "id": 7, "name": "Cy" }');
   *
   * normalize(data, user);
   * // => undefined
   * // Bucket "users": the id must be a non-empty string, got number.
   * // details: { code: 'idNotValid', bucket: 'users', found: 'number',
   * //            entity: { id: 7, name: 'Cy' } }
   *
   * @example
   * type User = { id: string; name: string };
   *
   * const user = schema<User>().entity('users');
   * const nobody: User = { id: '', name: 'Nobody' };
   *
   * normalize(nobody, user);
   * // => undefined
   * // Bucket "users": the id must be a non-empty string, got an empty string.
   * // details: { code: 'idNotValid', bucket: 'users',
   * //            found: 'an empty string',
   * //            entity: { id: '', name: 'Nobody' } }
   */
  ID_NOT_VALID: 'idNotValid',

  /**
   * What was given to `normalize` is not an object or a list.
   *
   * 1. Reported for `normalize` and `ingest`, for the value as a whole.
   *
   * @example
   * type User = { id: string; name: string };
   *
   * const user = schema<User>().entity('users');
   * const data = JSON.parse('5');
   *
   * normalize(data, user);
   * // => undefined
   * // The input must be an object, got number.
   * // details: { code: 'inputNotAnObject', found: 'number' }
   */
  INPUT_NOT_AN_OBJECT: 'inputNotAnObject',

  /**
   * What was given to `denormalize` as entities is not an object of
   * buckets.
   *
   * 1. Reported for `denormalize`: with a schema of the literal notation
   *    when nothing was given, with a schema of the builder notation when
   *    what was given is not an object of buckets.
   * 2. `found` says what was given instead, by its kind.
   *
   * @example
   * type User = { id: string; name: string };
   *
   * const user = schema<User>().entity('users');
   * const payload = JSON.parse('{ "result": "u1" }');
   *
   * denormalize(payload.result, user, payload.entities);
   * // => undefined
   * // The entities must be buckets of entities, got undefined.
   * // details: { code: 'entitiesNotValid', found: 'undefined' }
   */
  ENTITIES_NOT_VALID: 'entitiesNotValid',

  /**
   * A bucket was named that the schema does not describe.
   *
   * 1. Reported for `ingestPayload`, `crud` and `relationOps`.
   *
   * @example
   * type User = { id: string; name: string };
   *
   * const user = schema<User>().entity('users');
   * const adapter = createGraphAdapter({ store: createStore(), schema: [user] });
   * const payload = JSON.parse('{ "entities": { "drafts": {} }, "result": [] }');
   *
   * adapter.ingestPayload(payload);
   * // => undefined
   * // Bucket "drafts": the schema must describe the bucket.
   * // details: { code: 'bucketNotDescribed', bucket: 'drafts' }
   */
  BUCKET_NOT_DESCRIBED: 'bucketNotDescribed',

  /**
   * An entity of a flat payload has another id than the key it sits
   * under.
   *
   * 1. Reported for `ingestPayload`.
   *
   * @example
   * type User = { id: string; name: string };
   *
   * const user = schema<User>().entity('users');
   * const adapter = createGraphAdapter({ store: createStore(), schema: [user] });
   * const payload = JSON.parse(
   *   '{ "entities": { "users": { "u9": { "id": "u8", "name": "Ada" } } }, "result": [] }'
   * );
   *
   * adapter.ingestPayload(payload);
   * // => undefined
   * // Bucket "users", key "u9": the id of the entity must equal its key, got
   * // "u8".
   * // details: { code: 'idDiffersFromKey', bucket: 'users', key: 'u9',
   * //            id: 'u8', entity: { id: 'u8', name: 'Ada' } }
   */
  ID_DIFFERS_FROM_KEY: 'idDiffersFromKey',

  /**
   * A record handed to `crud` has another id than the call names.
   *
   * 1. Reported for `crud.create`, `crud.update` and `crud.upsert`.
   * 2. An id is never changed by a write.
   *
   * @example
   * type User = { id: string; name: string };
   *
   * const user = schema<User>().entity('users');
   * const adapter = createGraphAdapter({ store: createStore(), schema: [user] });
   *
   * adapter.graph.crud.update({ bucketKey: 'users', id: 'u1', partial: { id: 'u2' } });
   * // => undefined
   * // Bucket "users", id "u1": the id of the record must equal the id of the
   * // call, got "u2".
   * // details: { code: 'idDiffersFromCall', bucket: 'users', id: 'u1',
   * //            record: { id: 'u2' } }
   */
  ID_DIFFERS_FROM_CALL: 'idDiffersFromCall',

  /**
   * Where the schema names a list of entities, the value is not a list.
   *
   * 1. Reported for `ingestPayload`, `crud` and `relationOps`.
   * 2. A list that is missing or `null` passes: the entity then has no
   *    such list.
   *
   * @example
   * type Comment = { id: string; body: string };
   * type Post = { id: string; comments: Comment[] };
   *
   * const comment = schema<Comment>().entity('comments');
   * const post = schema<Post>().entity('posts', { comments: [comment] });
   * const adapter = createGraphAdapter({ store: createStore(), schema: [post] });
   * const payload = JSON.parse(
   *   '{ "entities": { "posts": { "p3": { "id": "p3", "comments": "c1" } } }, "result": [] }'
   * );
   *
   * adapter.ingestPayload(payload);
   * // => undefined
   * // Bucket "posts", list "comments": the value must be a list of string ids,
   * // got string.
   * // details: { code: 'listNotAList', bucket: 'posts', list: 'comments',
   * //            found: 'string', value: 'c1' }
   */
  LIST_NOT_A_LIST: 'listNotAList',

  /**
   * A list of entities holds an entry that is not a string with content.
   *
   * 1. Reported for `ingestPayload`, `crud` and `relationOps`.
   * 2. The first such entry is reported.
   *
   * @example
   * type Comment = { id: string; body: string };
   * type Post = { id: string; comments: Comment[] };
   *
   * const comment = schema<Comment>().entity('comments');
   * const post = schema<Post>().entity('posts', { comments: [comment] });
   * const adapter = createGraphAdapter({ store: createStore(), schema: [post] });
   * const payload = JSON.parse(
   *   '{ "entities": { "posts": { "p3": { "id": "p3", "comments": ["c1", 5] } } }, "result": [] }'
   * );
   *
   * adapter.ingestPayload(payload);
   * // => undefined
   * // Bucket "posts", list "comments", index 1: the entry must be a non-empty
   * // string, got number.
   * // details: { code: 'listHoldsNonId', bucket: 'posts', list: 'comments',
   * //            index: 1, found: 'number', ids: ['c1', 5] }
   */
  LIST_HOLDS_NON_ID: 'listHoldsNonId'
} as const;

/**
 * A code of `InputErrorCode`, as a type.
 *
 * 1. It is derived from the constant. A code that is added there is part
 *    of this type without a second list.
 * 2. A text that is not one of the codes does not compile.
 *
 * @example
 * const code: InputErrorCodeType = InputErrorCode.ID_NOT_VALID;
 * // 'idNotValid'
 *
 * // const wrong: InputErrorCodeType = 'idNotValld';
 * // does not compile: 'idNotValld' is not one of the codes
 */
export type InputErrorCodeType =
  (typeof InputErrorCode)[keyof typeof InputErrorCode];

/**
 * The codes of errors that come from the state of the data, not from the
 * call: the call was right, the data does not hold what was asked for. A
 * correct program can meet them.
 */
export const LookupErrorCode = {
  /**
   * An id was followed that is not stored.
   *
   * 1. Reported for `denormalize`, for the id it was given and for every
   *    id it reaches from there.
   * 2. Nothing of the result is handed out: it is whole, or it is not
   *    there. The first id that is missing is the one reported.
   *
   * @example
   * type User = { id: string; name: string };
   * type Post = { id: string; author: User };
   *
   * const user = schema<User>().entity('users');
   * const post = schema<Post>().entity('posts', { author: user });
   * const normalizedPost = normalize(
   *   { id: 'p1', author: { id: 'u1', name: 'Ada' } },
   *   post
   * );
   *
   * if (normalizedPost) {
   *   denormalize('p9', post, normalizedPost.entities);
   *   // => undefined
   *   // Bucket "posts", id "p9": the id must name a stored entity.
   *   // details: { code: 'notStored', bucket: 'posts', id: 'p9' }
   * }
   */
  NOT_STORED: 'notStored'
} as const;

/**
 * A code of `LookupErrorCode`, as a type.
 *
 * 1. It is derived from the constant, as `InputErrorCodeType` is from
 *    its own.
 *
 * @example
 * const code: LookupErrorCodeType = LookupErrorCode.NOT_STORED;
 * // 'notStored'
 */
export type LookupErrorCodeType =
  (typeof LookupErrorCode)[keyof typeof LookupErrorCode];

/**
 * Every code an error of data can have: the codes of `InputErrorCode` and
 * of `LookupErrorCode` together.
 *
 * 1. It is the type of `code` on an `EntitiesError` and in every shape of
 *    `ErrorDetails`.
 * 2. The two groups are for the reader. An error carries its code, not
 *    its group.
 *
 * @example
 * const codes: ErrorCodeType[] = [
 *   InputErrorCode.ID_NOT_VALID, // 'idNotValid'
 *   LookupErrorCode.NOT_STORED // 'notStored'
 * ];
 */
export type ErrorCodeType = InputErrorCodeType | LookupErrorCodeType;

// ============================================================================
// What each code carries. The code decides the fields.
// ============================================================================

/**
 * What `idNotValid` carries: where an entity belongs, the id is not a
 * string with content.
 *
 * @example
 * // What `normalize` reports for the user `{ id: 7, name: 'Cy' }`.
 * const details: IdNotValidDetails = {
 *   code: InputErrorCode.ID_NOT_VALID,
 *   bucket: 'users',
 *   found: 'number',
 *   entity: { id: 7, name: 'Cy' }
 * };
 */
export type IdNotValidDetails = {
  code: typeof InputErrorCode.ID_NOT_VALID;
  /** The bucket of the entity. */
  bucket: string;
  /**
   * What stood where the id belongs. The kind of the value, such as `'number'`,
   * or `'undefined'` for an object without an `id`, or `'an empty string'`.
   */
  found: string;
  /**
   * What stood where the entity belongs. It failed the check, so nothing is
   * known about it. A call that names only an id, like `crud.read`, has none.
   */
  entity: unknown;
};

/**
 * What `inputNotAnObject` carries: what was given to `normalize` is not an
 * object or a list.
 *
 * @example
 * // What `normalize` reports for the value `5`.
 * const details: InputNotAnObjectDetails = {
 *   code: InputErrorCode.INPUT_NOT_AN_OBJECT,
 *   found: 'number'
 * };
 */
export type InputNotAnObjectDetails = {
  code: typeof InputErrorCode.INPUT_NOT_AN_OBJECT;
  /**
   * The kind of the value that was given, such as `'number'`, `'string'` or
   * `'null'`.
   */
  found: string;
};

/**
 * What `entitiesNotValid` carries: what was given to `denormalize` as
 * entities is not an object of buckets.
 *
 * @example
 * // What `denormalize` reports when it is given no entities.
 * const details: EntitiesNotValidDetails = {
 *   code: InputErrorCode.ENTITIES_NOT_VALID,
 *   found: 'undefined'
 * };
 */
export type EntitiesNotValidDetails = {
  code: typeof InputErrorCode.ENTITIES_NOT_VALID;
  /**
   * The kind of the value that was given, such as `'undefined'` when nothing
   * was given.
   */
  found: string;
};

/**
 * What `bucketNotDescribed` carries: a bucket was named that the schema
 * does not describe.
 *
 * @example
 * // What `ingestPayload` reports for a payload with a bucket `drafts`.
 * const details: BucketNotDescribedDetails = {
 *   code: InputErrorCode.BUCKET_NOT_DESCRIBED,
 *   bucket: 'drafts'
 * };
 */
export type BucketNotDescribedDetails = {
  code: typeof InputErrorCode.BUCKET_NOT_DESCRIBED;
  /** The bucket name that was used. */
  bucket: string;
};

/**
 * What `idDiffersFromKey` carries: an entity of a flat payload has another
 * id than the key it sits under.
 *
 * @example
 * // What `ingestPayload` reports for `{ id: 'u8', name: 'Ada' }` under the
 * // key `u9`.
 * const details: IdDiffersFromKeyDetails = {
 *   code: InputErrorCode.ID_DIFFERS_FROM_KEY,
 *   bucket: 'users',
 *   key: 'u9',
 *   id: 'u8',
 *   entity: { id: 'u8', name: 'Ada' }
 * };
 */
export type IdDiffersFromKeyDetails = {
  code: typeof InputErrorCode.ID_DIFFERS_FROM_KEY;
  /** The bucket the entity sits in. */
  bucket: string;
  /** The key the entity sits under. */
  key: string;
  /** The entity's own id, the one that differs. */
  id: EntityId;
  /** The entity itself. */
  entity: EntityFields;
};

/**
 * What `idDiffersFromCall` carries: a record handed to `crud` has another
 * id than the call names.
 *
 * @example
 * // What `crud.update` reports for the id `u1` and the record
 * // `{ id: 'u2' }`.
 * const details: IdDiffersFromCallDetails = {
 *   code: InputErrorCode.ID_DIFFERS_FROM_CALL,
 *   bucket: 'users',
 *   id: 'u1',
 *   record: { id: 'u2' }
 * };
 */
export type IdDiffersFromCallDetails = {
  code: typeof InputErrorCode.ID_DIFFERS_FROM_CALL;
  /** The bucket the call names. */
  bucket: string;
  /** The id the call names. */
  id: EntityId;
  /** The record that was handed in. Its `id` is the other one. */
  record: EntityFields;
};

/**
 * What `listNotAList` carries: where the schema names a list of entities,
 * the value is not a list.
 *
 * @example
 * // What `ingestPayload` reports for a post with `comments: 'c1'`.
 * const details: ListNotAListDetails = {
 *   code: InputErrorCode.LIST_NOT_A_LIST,
 *   bucket: 'posts',
 *   list: 'comments',
 *   found: 'string',
 *   value: 'c1'
 * };
 */
export type ListNotAListDetails = {
  code: typeof InputErrorCode.LIST_NOT_A_LIST;
  /** The bucket of the entity that holds the list. */
  bucket: string;
  /** The field that names the list, such as `'comments'`. */
  list: string;
  /** The kind of the value that stood there, such as `'string'`. */
  found: string;
  /** The value itself. It failed the check, so nothing is known about it. */
  value: unknown;
};

/**
 * What `listHoldsNonId` carries: a list of entities holds an entry that is
 * not a string with content.
 *
 * @example
 * // What `ingestPayload` reports for a post with `comments: ['c1', 5]`.
 * const details: ListHoldsNonIdDetails = {
 *   code: InputErrorCode.LIST_HOLDS_NON_ID,
 *   bucket: 'posts',
 *   list: 'comments',
 *   index: 1,
 *   found: 'number',
 *   ids: ['c1', 5]
 * };
 */
export type ListHoldsNonIdDetails = {
  code: typeof InputErrorCode.LIST_HOLDS_NON_ID;
  /** The bucket of the entity that holds the list. */
  bucket: string;
  /** The field that names the list, such as `'comments'`. */
  list: string;
  /** Where the first entry that is not an id stands in the list. */
  index: number;
  /**
   * The kind of the entry at `index`, such as `'number'`, or
   * `'an empty string'`.
   */
  found: string;
  /**
   * The whole list. Its entries failed the check, so nothing is known about
   * them.
   */
  ids: readonly unknown[];
};

/**
 * What `notStored` carries: an id was followed that is not stored.
 *
 * @example
 * // What `denormalize` reports for the post `p9`.
 * const details: NotStoredDetails = {
 *   code: LookupErrorCode.NOT_STORED,
 *   bucket: 'posts',
 *   id: 'p9'
 * };
 */
export type NotStoredDetails = {
  code: typeof LookupErrorCode.NOT_STORED;
  /** The bucket that was looked into. */
  bucket: string;
  /** The id that is not stored in the bucket. */
  id: EntityId;
};

/**
 * The details of an error of data: one shape per code.
 *
 * | Code                 | Fields next to `code`                     |
 * | -------------------- | ----------------------------------------- |
 * | `idNotValid`         | `bucket`, `found`, `entity`               |
 * | `inputNotAnObject`   | `found`                                   |
 * | `entitiesNotValid`   | `found`                                   |
 * | `bucketNotDescribed` | `bucket`                                  |
 * | `idDiffersFromKey`   | `bucket`, `key`, `id`, `entity`           |
 * | `idDiffersFromCall`  | `bucket`, `id`, `record`                  |
 * | `listNotAList`       | `bucket`, `list`, `found`, `value`        |
 * | `listHoldsNonId`     | `bucket`, `list`, `index`, `found`, `ids` |
 * | `notStored`          | `bucket`, `id`                            |
 *
 * 1. `code` is the one field every shape has. It decides the others.
 * 2. After a comparison with one code, only the fields of that code can
 *    be read. A field of another code does not compile.
 * 3. A field that holds what failed a check is `unknown`: the `entity` of
 *    `idNotValid`, `value`, and the entries of `ids`.
 *
 * @example
 * const place = (details: ErrorDetails): string => {
 *   if (details.code === LookupErrorCode.NOT_STORED) {
 *     return `${details.bucket}/${details.id}`;
 *   }
 *
 *   return details.code;
 * };
 *
 * place({ code: LookupErrorCode.NOT_STORED, bucket: 'posts', id: 'p9' });
 * // => 'posts/p9'
 * place({ code: InputErrorCode.BUCKET_NOT_DESCRIBED, bucket: 'drafts' });
 * // => 'bucketNotDescribed'
 */
export type ErrorDetails =
  | IdNotValidDetails
  | InputNotAnObjectDetails
  | EntitiesNotValidDetails
  | BucketNotDescribedDetails
  | IdDiffersFromKeyDetails
  | IdDiffersFromCallDetails
  | ListNotAListDetails
  | ListHoldsNonIdDetails
  | NotStoredDetails;

// ============================================================================
// The error.
// ============================================================================

/**
 * Builds the message of an error of data from its details. Every sentence
 * of the library is written here, one per code.
 *
 * 1. The place comes first: the bucket, then the id or the key, then the
 *    list, then the index. Only what the code carries is named.
 * 2. The rule comes second, worded with "must".
 * 3. What was found comes last: `got ...`. Where the place already names
 *    it, as with an id that is not stored, the sentence ends with the rule.
 * 4. A code without a bucket has no place. The report names the operation
 *    in front of the message.
 * 5. A code that is added without a sentence does not compile.
 *
 * @param details - The facts of the error as values. Its `code` picks the
 *   sentence.
 * @returns The message: one sentence.
 *
 * @example
 * describeError({
 *   code: InputErrorCode.ID_NOT_VALID,
 *   bucket: 'users',
 *   found: 'number',
 *   entity: { id: 7, name: 'Cy' }
 * });
 * // => 'Bucket "users": the id must be a non-empty string, got number.'
 *
 * describeError({
 *   code: InputErrorCode.LIST_HOLDS_NON_ID,
 *   bucket: 'posts',
 *   list: 'comments',
 *   index: 1,
 *   found: 'number',
 *   ids: ['c1', 5]
 * });
 * // => 'Bucket "posts", list "comments", index 1: the entry must be a
 * //     non-empty string, got number.'
 *
 * describeError({ code: InputErrorCode.INPUT_NOT_AN_OBJECT, found: 'number' });
 * // => 'The input must be an object, got number.'
 */
const describeError = (details: ErrorDetails): string => {
  switch (details.code) {
    case InputErrorCode.ID_NOT_VALID:
      return `Bucket "${details.bucket}": the id must be a non-empty string, got ${details.found}.`;
    case InputErrorCode.INPUT_NOT_AN_OBJECT:
      return `The input must be an object, got ${details.found}.`;
    case InputErrorCode.ENTITIES_NOT_VALID:
      return `The entities must be buckets of entities, got ${details.found}.`;
    case InputErrorCode.BUCKET_NOT_DESCRIBED:
      return `Bucket "${details.bucket}": the schema must describe the bucket.`;
    case InputErrorCode.ID_DIFFERS_FROM_KEY:
      return `Bucket "${details.bucket}", key "${details.key}": the id of the entity must equal its key, got "${details.id}".`;
    case InputErrorCode.ID_DIFFERS_FROM_CALL:
      return `Bucket "${details.bucket}", id "${details.id}": the id of the record must equal the id of the call, got "${String(details.record.id)}".`;
    case InputErrorCode.LIST_NOT_A_LIST:
      return `Bucket "${details.bucket}", list "${details.list}": the value must be a list of string ids, got ${details.found}.`;
    case InputErrorCode.LIST_HOLDS_NON_ID:
      return `Bucket "${details.bucket}", list "${details.list}", index ${details.index}: the entry must be a non-empty string, got ${details.found}.`;
    case LookupErrorCode.NOT_STORED:
      return `Bucket "${details.bucket}", id "${details.id}": the id must name a stored entity.`;
  }
};

/**
 * An error of data: what a check throws when it meets data it cannot
 * accept.
 *
 * 1. `message` is the sentence of the code, built from the details
 *    (`describeError`). A check hands over the details only.
 * 2. `details` holds the same facts as values, so nothing has to be read
 *    out of the sentence. Its `code` decides which fields there are.
 * 3. `runOperation` knows an error of data by this class: an
 *    `EntitiesError` is reported, any other error passes on.
 * 4. It extends `Error`, not `TypeError`. Not every code is about a type:
 *    `notStored` says what is stored.
 *
 * @example
 * // What the check of an id throws for the user `{ id: 7, name: 'Cy' }`.
 * const error = new EntitiesError({
 *   code: InputErrorCode.ID_NOT_VALID,
 *   bucket: 'users',
 *   found: 'number',
 *   entity: { id: 7, name: 'Cy' }
 * });
 *
 * error.name; // 'EntitiesError'
 * error.message;
 * // 'Bucket "users": the id must be a non-empty string, got number.'
 * error.code; // 'idNotValid'
 * error instanceof Error; // true
 * error instanceof TypeError; // false
 *
 * // The code decides the fields.
 * const { details } = error;
 *
 * if (details.code === InputErrorCode.ID_NOT_VALID) {
 *   details.found; // 'number'
 *   details.entity; // { id: 7, name: 'Cy' }
 * }
 */
export class EntitiesError extends Error {
  /**
   * Which rule the data broke: a value of `InputErrorCode` or of
   * `LookupErrorCode`. Always the same as `details.code`.
   */
  code: ErrorCodeType;

  /**
   * The facts of the error as values: the code, and the fields of that
   * code, such as the bucket, the id and the entity.
   */
  details: ErrorDetails;

  /**
   * Creates the error of one check.
   *
   * 1. `message` is built from the details (`describeError`), so the
   *    sentence and the values cannot differ.
   * 2. `code` is taken from the details, so the two cannot differ.
   * 3. `name` becomes `'EntitiesError'`. That is what a stack trace shows.
   *
   * @param details - The facts of the error as values. Its `code` says
   *   which rule the data broke.
   */
  constructor(details: ErrorDetails) {
    super(describeError(details));
    this.name = 'EntitiesError';
    this.code = details.code;
    this.details = details;
  }
}

// ============================================================================
// The report.
// ============================================================================

/**
 * The names of the public operations on data. Each operation hands its
 * work to `runOperation` under its name, and the report shows that name.
 *
 * 1. One name per public function. `crud` and `relationOps` are objects of
 *    functions, so their names carry the object: `'crud.create'`.
 * 2. `ingest` of the adapter has no name of its own. It is `normalize`
 *    followed by `ingestPayload`, and an error is reported under the step
 *    that met it.
 * 3. The names are used as constants, never as spelled text: a name that
 *    does not exist does not compile.
 *
 * @example
 * runOperation(OperationName.CRUD_CREATE, () => true);
 * // => true
 *
 * // runOperation('crud.creat', () => true);
 * // does not compile: 'crud.creat' is not the name of an operation
 */
export const OperationName = {
  NORMALIZE: 'normalize',
  DENORMALIZE: 'denormalize',
  INGEST_PAYLOAD: 'ingestPayload',
  CRUD_CREATE: 'crud.create',
  CRUD_READ: 'crud.read',
  CRUD_UPDATE: 'crud.update',
  CRUD_UPSERT: 'crud.upsert',
  CRUD_REMOVE: 'crud.remove',
  RELATION_OPS_APPEND_IDS: 'relationOps.appendIds',
  RELATION_OPS_PREPEND_IDS: 'relationOps.prependIds',
  RELATION_OPS_REMOVE_IDS: 'relationOps.removeIds',
  RELATION_OPS_REPLACE_IDS: 'relationOps.replaceIds'
} as const;

/**
 * The name of an operation, as a type. Derived from `OperationName`.
 *
 * 1. It is the type of the first argument of `runOperation`, and of the
 *    second argument of a reporter.
 *
 * @example
 * const operation: OperationNameType = OperationName.DENORMALIZE;
 * // 'denormalize'
 */
export type OperationNameType =
  (typeof OperationName)[keyof typeof OperationName];

/**
 * A function that is told of an error of data.
 *
 * 1. It is called once for every error `runOperation` catches, after the
 *    work of the operation has stopped.
 * 2. It only receives. What it returns is not used: the operation answers
 *    `undefined` either way.
 * 3. The library has one, `reportToConsole`. Its tests put their own in
 *    its place with `setErrorReporter`.
 *
 * @param error - The error of data that was caught.
 * @param operation - The public operation that met it.
 * @returns Nothing.
 *
 * @example
 * const told: string[] = [];
 *
 * const reporter: ErrorReporter = (error, operation) => {
 *   told.push(`${operation}: ${error.code}`);
 * };
 *
 * reporter(
 *   new EntitiesError({
 *     code: LookupErrorCode.NOT_STORED,
 *     bucket: 'posts',
 *     id: 'p9'
 *   }),
 *   OperationName.DENORMALIZE
 * );
 * // told => ['denormalize: notStored']
 */
export type ErrorReporter = (
  error: EntitiesError,
  operation: OperationNameType
) => void;

/**
 * The report of the library: writes one error of data to the console.
 *
 * 1. A line with the name of the package, the operation and the message
 *    (`console.error`).
 * 2. A table of the details that are single values, with the operation in
 *    its first row (`console.table`).
 * 3. Below the table, each detail that is an object or a list, under its
 *    name: the entity, the record, the list of ids (`console.error`).
 *    Inside the table an object would open columns of its own.
 *
 * @param error - The error of data that was caught.
 * @param operation - The public operation that met it.
 * @returns Nothing.
 *
 * @example
 * type User = { id: string; name: string };
 *
 * const user = schema<User>().entity('users');
 * const data = JSON.parse('{ "id": 7, "name": "Cy" }');
 *
 * normalize(data, user);
 * // On the console:
 * //
 * // [jotai-entities] normalize: Bucket "users": the id must be a non-empty string, got number.
 * // ┌───────────┬──────────────┐
 * // │ (index)   │ Values       │
 * // ├───────────┼──────────────┤
 * // │ operation │ 'normalize'  │
 * // │ code      │ 'idNotValid' │
 * // │ bucket    │ 'users'      │
 * // │ found     │ 'number'     │
 * // └───────────┴──────────────┘
 * // entity: { id: 7, name: 'Cy' }
 */
const reportToConsole: ErrorReporter = (error, operation) => {
  const values: Record<string, unknown> = { operation };
  const objects: Record<string, object> = {};

  for (const [name, value] of Object.entries<unknown>(error.details)) {
    if (typeof value === 'object' && value !== null) {
      objects[name] = value;
    } else {
      values[name] = value;
    }
  }

  console.error(`[jotai-entities] ${operation}: ${error.message}`);
  console.table(values);

  for (const [name, value] of Object.entries(objects)) {
    console.error(`${name}:`, value);
  }
};

/**
 * The reporter in place. `runOperation` tells it of every error of data.
 *
 * 1. It starts as `reportToConsole`.
 * 2. Only `setErrorReporter` changes it, and hands back the way to undo
 *    that.
 */
let currentReporter: ErrorReporter = reportToConsole;

/**
 * Puts another function in the place of the report.
 *
 * 1. Not part of the package's entries. What happens on an error of data
 *    is decided by the library; the library's own tests use this function
 *    to see what was reported.
 * 2. From the call on, every error of data goes to `reporter`, and
 *    nothing is written to the console.
 * 3. The returned function puts back the reporter that was in place
 *    before the call, so that a test leaves nothing behind for the next.
 *
 * @param reporter - The function that is told of every error of data from
 *   now on.
 * @returns A function that puts the earlier reporter back.
 *
 * @example
 * type User = { id: string; name: string };
 *
 * const user = schema<User>().entity('users');
 * const data = JSON.parse('{ "id": 7, "name": "Cy" }');
 *
 * const reported: ErrorCodeType[] = [];
 * const restore = setErrorReporter(error => {
 *   reported.push(error.code);
 * });
 *
 * normalize(data, user);
 * // => undefined, and nothing on the console
 * // reported => ['idNotValid']
 *
 * restore();
 *
 * normalize(data, user);
 * // => undefined, and the report is on the console again
 * // reported => ['idNotValid']
 */
export const setErrorReporter = (reporter: ErrorReporter): (() => void) => {
  const earlier = currentReporter;
  currentReporter = reporter;

  return () => {
    currentReporter = earlier;
  };
};

/**
 * Runs the work of one public operation on data. It holds the one
 * `try`/`catch` of the library.
 *
 * 1. The work runs through: its result is returned as it is.
 * 2. The work throws an error of data (`EntitiesError`): the error goes to
 *    the report together with the operation, and `undefined` is returned.
 *    Nothing is thrown to the caller.
 * 3. The work throws anything else: it passes on untouched. That is an
 *    error in how a schema is set up, an error of the engine, or a bug.
 * 4. The body of an operation stays as it was. It is handed in as a
 *    function, and its checks throw where they always threw.
 *
 * Type parameters:
 * - `Result`: what the work returns.
 *
 * @param operation - The name of the public operation, a value of
 *   `OperationName`. The report names it.
 * @param work - The body of the operation, as a function without
 *   arguments.
 * @returns What `work` returns, or `undefined` when an error of data was
 *   reported.
 * @throws Whatever `work` throws that is not an `EntitiesError`.
 *
 * @example
 * // 1. The work runs through.
 * runOperation(OperationName.NORMALIZE, () => 'stored');
 * // => 'stored'
 *
 * // 2. A check in the work throws an error of data.
 * runOperation(OperationName.NORMALIZE, () => {
 *   assertEntityId('users', 7);
 *   return 'stored';
 * });
 * // => undefined
 * // reported under 'normalize':
 * // Bucket "users": the id must be a non-empty string, got number.
 *
 * // 3. The work throws anything else.
 * runOperation(OperationName.NORMALIZE, () => {
 *   throw new RangeError('Maximum call stack size exceeded');
 * });
 * // RangeError: Maximum call stack size exceeded
 */
export const runOperation = <Result>(
  operation: OperationNameType,
  work: () => Result
): Result | undefined => {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof EntitiesError)) {
      throw error;
    }

    currentReporter(error, operation);

    return undefined;
  }
};
