import type { CrudEntityRef } from './crud-utils';
import { getValueAtPath } from './entity-store';
import type { EntityBucketMap, EntityRecord } from './types';
import { EntitiesError, InputErrorCode } from '../../normalizer/errors';
import type { BucketPlan } from '../../normalizer/schema-plan';
import { assertEntityId } from '../../normalizer/utils';
import { describeValueKind } from '../../utils/type-utils';
import { isArray, isPlainObject, isRecord } from '../../utils/guards';

/**
 * Input rules: what the adapter accepts at its entry points.
 *
 * 1. Input that breaks a rule is not repaired and not ignored. The check
 *    throws an `EntitiesError` before anything is read or written, so the
 *    store is left exactly as it was. The call reports the error and
 *    answers `undefined`.
 * 2. Every message starts with the bucket: `Bucket "posts": ...`. The
 *    sentences are built in `errors.ts` (`describeError`).
 * 3. The rules know buckets, ids and list names. They use no store.
 */

/**
 * Checks that the schema declares the requested bucket.
 * The caller must resolve `plan` for the same `bucketKey`.
 *
 * 1. Reject an undefined plan. The resolver includes root buckets and
 *    buckets reachable through their relations.
 * 2. Accept any defined plan, even when the store has no entities for
 *    this bucket. This check uses only the schema.
 *
 * @example
 * // The schema reaches comments through posts.
 * const plan = resolver('comments');
 * assertDeclaredBucket(plan, 'comments');
 * // Passes. The caller can now read plan.listPaths.
 *
 * @example
 * assertDeclaredBucket(resolver('drafts'), 'drafts');
 * // EntitiesError: Bucket "drafts": the schema must describe the bucket.
 *
 * @param plan - The result of resolving the requested bucket.
 * @param bucketKey - The bucket to name in the error.
 * @returns Nothing. TypeScript narrows `plan` to `BucketPlan` on success.
 * @throws {EntitiesError} If the schema does not declare the bucket.
 */
export function assertDeclaredBucket(
  plan: BucketPlan | undefined,
  bucketKey: string
): asserts plan is BucketPlan {
  if (plan === undefined) {
    throw new EntitiesError({
      code: InputErrorCode.BUCKET_NOT_DESCRIBED,
      bucket: bucketKey
    });
  }
}

/**
 * Checks the key and id of one entity in a normalized payload.
 * Ingest requires the entity to carry its own id.
 *
 * 1. `assertEntityId` checks the dictionary key first.
 * 2. `assertEntityId` checks that the entity has a non-empty string id.
 * 3. Compare the id with the key. Both must identify the same entity.
 *
 * @example
 * assertEntityKeyMatchesId('posts', 'p1', { id: 'p1', title: 'Post 1' });
 * // Passes.
 *
 * @example
 * assertEntityKeyMatchesId('posts', '', { id: 'p1' });
 * // EntitiesError: Bucket "posts": the id must be a non-empty string, got
 * // an empty string.
 *
 * @example
 * assertEntityKeyMatchesId('posts', 'p1', { title: 'Post 1' });
 * // EntitiesError: Bucket "posts": the id must be a non-empty string, got
 * // undefined.
 *
 * @example
 * assertEntityKeyMatchesId('posts', 'p1', { id: 'p2' });
 * // EntitiesError: Bucket "posts", key "p1": the id of the entity must equal
 * // its key, got "p2".
 *
 * @param bucketKey - The bucket containing the entity.
 * @param key - The dictionary key under which the entity was supplied.
 * @param entity - The entity stored under that key in the payload.
 * @returns Nothing.
 * @throws {EntitiesError} If the key or id is invalid, or the two differ.
 */
export const assertEntityKeyMatchesId = (
  bucketKey: string,
  key: string,
  entity: EntityRecord
): void => {
  const { id } = entity;

  assertEntityId(bucketKey, key, entity);
  assertEntityId(bucketKey, id, entity);

  if (id !== key) {
    throw new EntitiesError({
      code: InputErrorCode.ID_DIFFERS_FROM_KEY,
      bucket: bucketKey,
      key,
      id,
      entity
    });
  }
};

/**
 * Checks that a CRUD record keeps the id of the call.
 * The caller has already checked the entity reference.
 *
 * 1. Accept an omitted or explicitly `undefined` id. The call supplies it.
 * 2. If the record supplies an id, require it to equal the id of the call.
 *
 * @example
 * assertRecordId('posts', 'p1', { title: 'Hello' });
 * assertRecordId('posts', 'p1', { id: undefined });
 * assertRecordId('posts', 'p1', { id: 'p1', title: 'Hello' });
 * // All three calls pass.
 *
 * @example
 * assertRecordId('posts', 'p1', { id: 'p2', title: 'Hello' });
 * // EntitiesError: Bucket "posts", id "p1": the id of the record must equal
 * // the id of the call, got "p2".
 *
 * @param bucketKey - The bucket named by the call.
 * @param id - The validated id of the call.
 * @param record - The entity or partial record supplied to the write.
 * @returns Nothing.
 * @throws {EntitiesError} If the record supplies a different id.
 */
export const assertRecordId = (
  bucketKey: string,
  id: string,
  record: EntityRecord
): void => {
  const { id: recordId } = record;

  if (recordId !== undefined && recordId !== id) {
    throw new EntitiesError({
      code: InputErrorCode.ID_DIFFERS_FROM_CALL,
      bucket: bucketKey,
      id,
      record
    });
  }
};

/**
 * Checks the fields that the schema declares as list relations.
 * The caller supplies the list paths for this bucket.
 *
 * 1. Read each declared path with `getValueAtPath`. Ignore other fields.
 * 2. Skip a missing, `undefined` or `null` value.
 * 3. For each remaining value, `assertRelationIds` requires an array of
 *    non-empty string ids. An empty array is valid.
 *
 * @example
 * const paths = ['comments'];
 * assertDeclaredLists('posts', { comments: ['c1'] }, paths);
 * assertDeclaredLists('posts', { comments: [] }, paths);
 * assertDeclaredLists('posts', { comments: null }, paths);
 * assertDeclaredLists('posts', { tags: [1, 2] }, paths);
 * // All four calls pass. Only comments is a declared relation.
 *
 * @example
 * assertDeclaredLists('posts', { comments: 'c1' }, ['comments']);
 * // EntitiesError: Bucket "posts", list "comments": the value must be a list
 * // of string ids, got string.
 *
 * @example
 * assertDeclaredLists('posts', { comments: ['c1', ''] }, ['comments']);
 * // EntitiesError: Bucket "posts", list "comments", index 1: the entry must
 * // be a non-empty string, got an empty string.
 *
 * @param bucketKey - The bucket containing the record.
 * @param entity - The record supplied to CRUD or ingest.
 * @param declaredPaths - The list relation paths from the bucket plan.
 * @returns Nothing.
 * @throws {EntitiesError} If a checked value is not an array or contains
 *   an invalid id.
 */
export const assertDeclaredLists = (
  bucketKey: string,
  entity: EntityRecord,
  declaredPaths: readonly string[]
): void => {
  for (const relationPath of declaredPaths) {
    const value = getValueAtPath(entity, relationPath);
    if (value === undefined || value === null) {
      continue;
    }

    assertRelationIds(bucketKey, relationPath, value);
  }
};

type EntityReference = CrudEntityRef<EntityBucketMap>;

/**
 * Checks the bucket and id of a CRUD or relation operation.
 *
 * 1. Validate the bucket before the id so an undeclared bucket
 *    takes precedence when both are invalid.
 * 2. A valid reference does not require the entity to exist
 *    in the store.
 *
 * @param plan - The result of resolving `input.bucketKey` against the schema.
 * @param input - The bucket key and id supplied by the operation.
 * @returns Nothing. TypeScript narrows `plan` to `BucketPlan` on success.
 * @throws {EntitiesError} If the bucket is undeclared or the id is invalid.
 */
export function assertEntityReference(
  plan: BucketPlan | undefined,
  { bucketKey, id }: EntityReference
): asserts plan is BucketPlan {
  assertDeclaredBucket(plan, bucketKey);
  assertEntityId(bucketKey, id);
}

/**
 * Validates the record supplied to `create`, `update` or `upsert`.
 *
 * 1. The operation already supplies the entity id. If the record
 *    also supplies an id, both must match.
 * 2. Validate list relations using the same bucket plan that
 *    determines how the record will be merged.
 *
 * @param plan - The bucket plan checked by `assertEntityReference`.
 * @param input - The validated bucket key and id of the call.
 * @param record - `entity` for create or `partial` for update and upsert.
 * @returns Nothing.
 * @throws {EntitiesError} If the record id differs or a declared list is invalid.
 */
export function assertEntityRecord(
  plan: BucketPlan,
  { bucketKey, id }: EntityReference,
  record: EntityRecord
): void {
  assertRecordId(bucketKey, id, record);
  assertDeclaredLists(bucketKey, record, plan.listPaths);
}

/**
 * Checks the owner reference and ids supplied to a relation write.
 *
 * 1. Validate the owner's bucket and id before checking the
 *    supplied relation ids.
 * 2. Invalid input is reported even when the owner does not
 *    exist or the relation path is undeclared.
 *
 * @param plan - The result of resolving the owner's bucket.
 * @param input - The owner reference, relation path and supplied ids.
 * @returns Nothing.
 * @throws {EntitiesError} If the reference or list of ids is invalid.
 */
export const assertRelationWriteInput = (
  plan: BucketPlan | undefined,
  input: EntityReference & { relationPath: string; ids: unknown }
): void => {
  assertEntityReference(plan, input);
  assertRelationIds(input.bucketKey, input.relationPath, input.ids);
};

/**
 * Checks one bucket in a normalized payload before any store access.
 *
 * 1. The schema must declare the bucket even when its value is
 *    empty or null.
 * 2. Skip bucket values that are not objects and entity values
 *    that are not plain objects.
 * 3. Each remaining entity must carry an id matching its key
 *    and satisfy the bucket's declared list relations.
 *
 * @example
 * const plan = resolver('posts');
 * assertIngestBucket(plan, 'posts', {
 *   p1: { id: 'p1', comments: ['c1'] }, // Validated
 *   p2: null                            // Skipped
 * });
 *
 * @param plan - The result of resolving this bucket against the schema.
 * @param bucketKey - The bucket name in the payload.
 * @param bucket - The value under that name.
 * @returns Nothing. TypeScript narrows `plan` to `BucketPlan` on success.
 * @throws {EntitiesError} If the bucket is undeclared, a checked key or id
 *   is invalid, an id differs from its key, or a declared list is invalid.
 */
export function assertIngestBucket(
  plan: BucketPlan | undefined,
  bucketKey: string,
  bucket: unknown
): asserts plan is BucketPlan {
  assertDeclaredBucket(plan, bucketKey);
  if (!isRecord(bucket)) {
    return;
  }

  for (const [key, entity] of Object.entries(bucket)) {
    if (!isPlainObject(entity)) {
      continue;
    }

    assertEntityKeyMatchesId(bucketKey, key, entity);
    assertDeclaredLists(bucketKey, entity, plan.listPaths);
  }
}

/**
 * Checks an array of ids supplied for a relation.
 * Callers that allow missing or null list fields skip them before this check.
 *
 * 1. `isArray` requires an array. An empty array passes.
 * 2. Check each element in order. Report the first entry that is not a
 *    non-empty string, including its zero-based index.
 *
 * @example
 * assertRelationIds('posts', 'comments', []);
 * assertRelationIds('posts', 'comments', ['c1', 'c2']);
 * // Both calls pass.
 *
 * @example
 * assertRelationIds('posts', 'comments', null);
 * // EntitiesError: Bucket "posts", list "comments": the value must be a list
 * // of string ids, got null.
 *
 * @example
 * assertRelationIds('posts', 'comments', ['c1', 7]);
 * // EntitiesError: Bucket "posts", list "comments", index 1: the entry must
 * // be a non-empty string, got number.
 *
 * @example
 * assertRelationIds('posts', 'comments', ['c1', '']);
 * // EntitiesError: Bucket "posts", list "comments", index 1: the entry must
 * // be a non-empty string, got an empty string.
 *
 * @param bucketKey - The bucket of the entity that owns the list.
 * @param relationPath - The path of the list inside the entity.
 * @param ids - The value supplied as the list of ids.
 * @returns Nothing.
 * @throws {EntitiesError} If the value is not an array or an id is invalid.
 */
export const assertRelationIds = (
  bucketKey: string,
  relationPath: string,
  ids: unknown
): void => {
  if (!isArray(ids)) {
    throw new EntitiesError({
      code: InputErrorCode.LIST_NOT_A_LIST,
      bucket: bucketKey,
      list: relationPath,
      found: describeValueKind(ids),
      value: ids
    });
  }

  for (const [index, id] of ids.entries()) {
    if (typeof id === 'string' && id !== '') {
      continue;
    }

    const found = id === '' ? 'an empty string' : describeValueKind(id);
    throw new EntitiesError({
      code: InputErrorCode.LIST_HOLDS_NON_ID,
      bucket: bucketKey,
      list: relationPath,
      index,
      found,
      ids
    });
  }
};
