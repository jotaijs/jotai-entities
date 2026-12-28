import { mergeEntityRecord } from '../../merge-v2';
import {
  getValueAtPath,
  overlayRelations,
  removeValueAtPath,
  splitEntityRecord
} from './entity-store';
import { assertIngestBucket } from './input-rules';
import { applyNormalizedRelationOps } from './relation-store';
import {
  declaredListRelationPaths,
  type RelationResolver
} from './schema-relations';
import type {
  BucketWrite,
  EntityLists,
  EntityWrite,
  GraphStore,
  IngestWrite
} from './store-port';
import type {
  DeleteEntityPatch,
  EntityMergePatch,
  EntityRecord,
  IngestPayload,
  RelationOpsPatch
} from './types';
import { RelationOpKind } from './types';
import {
  areStringArraysEqual,
  dedupeStringArray,
  isStringArray
} from '../../utils/string-array';
import { isArray, isPlainObject, isRecord } from '../../utils/guards';
import { stringKeysOf } from '../../utils/type-utils';

const isEntityRecord = (value: unknown): value is EntityRecord => {
  return isPlainObject(value);
};

const areEntityValuesEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }

  if (isArray(left) && isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }

    for (let index = 0; index < left.length; index += 1) {
      if (!areEntityValuesEqual(left[index], right[index])) {
        return false;
      }
    }

    return true;
  }

  if (isPlainObject(left) && isPlainObject(right)) {
    const leftRecord: Record<string, unknown> = left;
    const rightRecord: Record<string, unknown> = right;
    const leftKeys = stringKeysOf(leftRecord);
    const rightKeys = stringKeysOf(rightRecord);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }

    for (const key of leftKeys) {
      if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) {
        return false;
      }

      if (!areEntityValuesEqual(leftRecord[key], rightRecord[key])) {
        return false;
      }
    }

    return true;
  }

  return false;
};

const prependUniqueIds = (
  existingIds: readonly string[],
  headIds: readonly string[]
): string[] => {
  const normalizedHeadIds = dedupeStringArray(headIds);
  const normalizedHeadIdSet = new Set(normalizedHeadIds);
  const retainedIds = existingIds.filter(id => !normalizedHeadIdSet.has(id));
  return [...normalizedHeadIds, ...retainedIds];
};

const resolveRelationIdsAfterPatch = (
  existingRelationIds: readonly string[],
  patch: RelationOpsPatch
): string[] => {
  if ('ids' in patch) {
    const normalizedIds = dedupeStringArray(patch.ids);

    switch (patch.kind) {
      case RelationOpKind.APPEND:
        return applyNormalizedRelationOps(existingRelationIds, {
          add: normalizedIds
        });
      case RelationOpKind.PREPEND:
        return prependUniqueIds(existingRelationIds, normalizedIds);
      case RelationOpKind.REMOVE:
        return applyNormalizedRelationOps(existingRelationIds, {
          remove: normalizedIds
        });
      case RelationOpKind.REPLACE:
        return normalizedIds;
      default:
        return existingRelationIds.slice();
    }
  }

  return applyNormalizedRelationOps(existingRelationIds, {
    add: patch.add,
    remove: patch.remove
  });
};

/**
 * What the write rules work with.
 *
 * 1. `store`: where the data is kept, reached through the store port only.
 * 2. `relationResolver`: what the bound schema declares as relations.
 *
 * @example
 * const context: GraphWriteContext = {
 *   store: createJotaiGraphStore(jotaiStore, registry),
 *   relationResolver: createRelationResolver([postSchema])
 * };
 */
export type GraphWriteContext = {
  store: GraphStore;
  relationResolver: RelationResolver;
};

/**
 * What the store holds for one entity: its own fields, and its lists.
 */
type StoredEntity = {
  fields: EntityRecord;
  lists: EntityLists;
};

/** The lists of an entity that has none. Shared and never written to. */
const NO_LISTS: EntityLists = new Map<string, string[]>();

/**
 * Reads what is stored for one entity.
 *
 * @param store - The store port to read from.
 * @param bucketKey - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns The stored fields and lists, or `undefined` when the entity is
 *   not stored.
 *
 * @example
 * readStoredEntity(store, 'posts', 'p1');
 * // => { fields: { id: 'p1', title: 'Post 1' },
 * //      lists: Map { 'comments' => ['c1'] } }
 * readStoredEntity(store, 'posts', 'missing');
 * // => undefined
 */
const readStoredEntity = (
  store: GraphStore,
  bucketKey: string,
  id: string
): StoredEntity | undefined => {
  const fields = store.readEntity(bucketKey, id);
  if (fields === undefined) {
    return undefined;
  }

  return {
    fields,
    lists: store.readEntityLists(bucketKey, id) ?? NO_LISTS
  };
};

/**
 * What a write starts from: the stored entity, or `{ id }` without lists for
 * an entity that is not stored yet.
 *
 * @param stored - What the store holds for the entity, if anything.
 * @param id - The id of the entity.
 * @returns The stored slices, or the slices of a new entity.
 */
const startingSlices = (
  stored: StoredEntity | undefined,
  id: string
): StoredEntity => {
  return stored ?? { fields: { id }, lists: NO_LISTS };
};

/**
 * Works out what has to be stored for an entity to hold a whole record, and
 * leaves alone every slice that did not change.
 *
 * 1. The record is taken apart into its fields and its lists
 *    (`splitEntityRecord`). This is the one place where a write that carries
 *    both is split.
 * 2. Fields equal to the stored ones, compared in depth, are prepared with
 *    the stored reference. So is every list whose ids are equal. The store
 *    replaces nothing it gets the same reference for, so nobody reading an
 *    unchanged slice is notified.
 * 3. Nothing is prepared at all when no slice changed, unless the entity is
 *    new: a new entity is always created.
 * 4. Nothing is stored here. The caller hands the prepared write to the
 *    store, together with those of other entities of the same bucket where
 *    there are any.
 *
 * @param id - The id of the entity.
 * @param stored - What the store holds for the entity, if anything.
 * @param record - The whole record the entity should have.
 * @param declaredPaths - The list-relation paths the schema declares for the
 *   entity's bucket.
 * @returns The write to hand to the store, or `undefined` when nothing has
 *   to be stored.
 *
 * @example
 * // stored: fields { id: 'p1', title: 'Post 1' }, lists { comments: ['c1'] }
 * prepareEntityWrite(
 *   'p1', stored,
 *   { id: 'p1', title: 'New', comments: ['c1'] },
 *   ['comments']
 * );
 * // => { id: 'p1', fields: <new>, lists: <stored array> }
 * //    Readers of the list will not be notified.
 *
 * prepareEntityWrite(
 *   'p1', stored,
 *   { id: 'p1', title: 'Post 1', comments: ['c1'] },
 *   ['comments']
 * );
 * // => undefined
 */
const prepareEntityWrite = (
  id: string,
  stored: StoredEntity | undefined,
  record: EntityRecord,
  declaredPaths: readonly string[]
): EntityWrite | undefined => {
  const start = startingSlices(stored, id);
  const next = splitEntityRecord(record, declaredPaths);

  const fields = areEntityValuesEqual(start.fields, next.fields)
    ? start.fields
    : next.fields;

  const lists = new Map<string, string[]>();
  let listsChanged = start.lists.size !== next.lists.size;

  for (const [relationPath, ids] of next.lists) {
    const startIds = start.lists.get(relationPath);

    if (startIds !== undefined && areStringArraysEqual(startIds, ids)) {
      // Unchanged: keep the stored array, not the equal new one.
      lists.set(relationPath, startIds);
      continue;
    }

    lists.set(relationPath, ids);
    listsChanged = true;
  }

  const changed = !Object.is(fields, start.fields) || listsChanged;

  return changed || stored === undefined ? { id, fields, lists } : undefined;
};

/**
 * Merges the entities of a normalized payload into the graph.
 *
 * 1. Validate every bucket before the first store read.
 * 2. Collect changes by bucket. Keep omitted fields, replace supplied
 *    lists and append new entities in payload order.
 * 3. After processing all buckets, publish their changes and the result
 *    in one write. Subscribers see the complete collection at once.
 * 4. Skip the write when both the entities and the result are unchanged.
 *
 * @example
 * // The posts bucket is empty.
 * ingestNormalizedPayload(context, {
 *   entities: {
 *     posts: {
 *       p1: { id: 'p1' },
 *       p2: { id: 'p2' },
 *       p3: { id: 'p3' }
 *     }
 *   },
 *   result: ['p1', 'p2', 'p3']
 * });
 *
 * // What a subscriber to the post order would observe
 * //
 * // Without batching (hypothetical, for comparison only)
 * //   Notification 1 → ['p1']
 * //   Notification 2 → ['p1', 'p2']
 * //   Notification 3 → ['p1', 'p2', 'p3']
 * //
 * // With batching (actual ingest behavior)
 * //   Notification 1 → ['p1', 'p2', 'p3']
 * //
 * // Repeating the same payload produces no notifications.
 *
 * @example
 * // stored: posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c1', 'c2'] }
 * ingestNormalizedPayload(context, {
 *   entities: { posts: { p1: { id: 'p1', comments: ['c3'] } } },
 *   result: undefined
 * });
 *
 * // posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c3'] }
 * // The title is kept. The supplied list replaces the previous list.
 * // Only the list changes. The fields retain their reference.
 *
 * @param context - The graph store and schema's relation resolver.
 * @param payload - The normalized payload to merge into the graph.
 * @returns Nothing.
 * @throws {EntitiesError} When the payload breaks an input rule.
 */
export const ingestNormalizedPayload = (
  context: GraphWriteContext,
  payload: IngestPayload
): void => {
  const { store, relationResolver } = context;
  const buckets = payload.entities;
  if (!isRecord(buckets)) {
    return;
  }

  // Check every bucket before the first store read. Keep the exact list
  // paths used by validation for the merge, local to this payload.
  const validatedBuckets = Object.entries(buckets).map(
    ([bucketKey, bucket]) => {
      const plan = relationResolver(bucketKey);
      assertIngestBucket(plan, bucketKey, bucket);
      return { bucketKey, bucket, listPaths: plan.listPaths };
    }
  );

  const bucketWrites: BucketWrite[] = [];
  for (const { bucketKey, bucket, listPaths } of validatedBuckets) {
    if (!isRecord(bucket)) {
      continue;
    }

    // Collected and stored in one call: the bucket changes once, however
    // many of its entities are new.
    const writes: EntityWrite[] = [];

    for (const id of stringKeysOf(bucket)) {
      const candidate = bucket[id];
      if (!isEntityRecord(candidate)) {
        continue;
      }

      const stored = readStoredEntity(store, bucketKey, id);
      const start = startingSlices(stored, id);
      const existingEntity = overlayRelations(start.fields, [...start.lists]);
      const mergedEntity = mergeEntityRecord(existingEntity, candidate);
      const write = prepareEntityWrite(id, stored, mergedEntity, listPaths);

      if (write) {
        writes.push(write);
      }
    }

    if (writes.length > 0) {
      bucketWrites.push({ bucketKey, entities: writes });
    }
  }

  const ingestWrite: IngestWrite = {
    buckets: bucketWrites
  };

  // The result is a slice like any other: an equal one keeps its reference.
  if (!areEntityValuesEqual(store.readResult(), payload.result)) {
    ingestWrite.result = payload.result;
  } else if (bucketWrites.length === 0) {
    return;
  }

  store.writeIngest(ingestWrite);
};

/**
 * Merges a partial record into one entity and stores the outcome.
 *
 * 1. The merged entity is stored as its slices: its fields, and one list of
 *    ids per list relation (`prepareEntityWrite`). A slice equal to the
 *    stored one, compared by content, keeps its reference. So a partial
 *    whose values are already stored, a list with the same ids included,
 *    writes nothing and notifies nobody.
 * 2. The record of the patch is not checked here. The entry points check
 *    its declared lists before they call this (`AssertEntityRecordFn`), so a
 *    record that breaks the rule never reaches the store.
 * 3. An entity that is not stored yet starts as `{ id }`: the partial is
 *    merged into that record, and the entity is created with it, also when
 *    the partial adds nothing to `{ id }`.
 * 4. The merge itself is `mergeEntityRecord`. It works on the whole record:
 *    the stored fields joined with the stored lists.
 * 5. The bucket key and the id of the patch are not checked here. The entry
 *    points check them before they call this (`AssertEntityRefFn`).
 *
 * @param context - The store port and the schema's relations.
 * @param patch - The bucket key and id of the entity, and the partial record
 *   to merge in.
 *
 * @example
 * // stored: posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c1'] }
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'Post 1' }
 * });
 * // Nothing is written.
 *
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'Post 1', comments: ['c1'] }
 * });
 * // Nothing is written either: the list is a new array, but its ids are
 * // the stored ones.
 *
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'New' }
 * });
 * // posts/p1 = { id: 'p1', title: 'New', comments: ['c1'] }
 * // The fields are replaced; the list 'comments' keeps its array.
 *
 * @example
 * // posts/p9 is not stored.
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p9',
 *   partial: { id: 'p9' }
 * });
 * // posts/p9 = { id: 'p9' } exists now
 */
export const applyEntityMergePatch = (
  context: GraphWriteContext,
  patch: EntityMergePatch
): void => {
  const { store, relationResolver } = context;
  const declaredPaths = declaredListRelationPaths(
    relationResolver,
    patch.bucketKey
  );

  const stored = readStoredEntity(store, patch.bucketKey, patch.id);
  const start = startingSlices(stored, patch.id);
  const existingEntity = overlayRelations(start.fields, [...start.lists]);
  const mergedEntity = mergeEntityRecord(existingEntity, patch.partial);

  const write = prepareEntityWrite(
    patch.id,
    stored,
    mergedEntity,
    declaredPaths
  );

  if (write) {
    store.writeEntities(patch.bucketKey, [write]);
  }
};

/**
 * Changes one relation list of an entity and stores the outcome.
 *
 * 1. The ids of a list are stored once, in the list kept next to the
 *    entity. Only that list is written: the entity's fields keep their
 *    reference, so a reader of the fields is not notified.
 * 2. A patch that changes no id writes nothing and notifies nobody.
 * 3. A list that is not kept yet starts from the ids the fields hold at that
 *    path, if they hold a list there, and is kept on its own from then on.
 *    Starting to keep a list is a write, also when the list stays empty.
 * 4. Duplicate ids in the patch are removed before it is applied.
 * 5. An entity that is not stored yet is created with `{ id }` as its
 *    fields.
 *
 * @param context - The store port and the schema's relations.
 * @param patch - The bucket key and id of the entity, the path of the list,
 *   and what to do with it: a `kind` with `ids`, or `add` and `remove`.
 *
 * @example
 * // What each kind of patch makes of the kept list ['c1', 'c2']:
 * // { kind: 'append',  ids: ['c2', 'c3'] }   => ['c1', 'c2', 'c3']
 * // { kind: 'prepend', ids: ['c2', 'c0'] }   => ['c2', 'c0', 'c1']
 * // { kind: 'remove',  ids: ['c1'] }         => ['c2']
 * // { kind: 'replace', ids: ['c9'] }         => ['c9']
 * // { add: ['c3'], remove: ['c1'] }          => ['c2', 'c3']
 *
 * @example
 * // stored after an ingest: posts/p1 = { id: 'p1', comments: ['c1'] }
 * const appendKnownId: RelationOpsPatch = {
 *   kind: 'append',
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   relationPath: 'comments',
 *   ids: ['c1']
 * };
 *
 * applyRelationOps(context, appendKnownId);
 * // The list holds 'c1' already: nothing is written and nobody is
 * // notified.
 *
 * @example
 * // posts/p5 is not stored.
 * applyRelationOps(context, {
 *   kind: 'append',
 *   bucketKey: 'posts',
 *   id: 'p5',
 *   relationPath: 'comments',
 *   ids: ['c1']
 * });
 * // posts/p5 = { id: 'p5', comments: ['c1'] }
 */
export const applyRelationOps = (
  context: GraphWriteContext,
  patch: RelationOpsPatch
): void => {
  const { store } = context;

  const stored = readStoredEntity(store, patch.bucketKey, patch.id);
  const start = startingSlices(stored, patch.id);
  const storedRelationIds = start.lists.get(patch.relationPath);

  // A list that is not kept yet starts from the ids the fields hold at that
  // path, if they hold a list there at all.
  const fieldValue = getValueAtPath(start.fields, patch.relationPath);
  const existingRelationIds =
    storedRelationIds ??
    dedupeStringArray(isStringArray(fieldValue) ? fieldValue : []);

  const mergedRelationIds = resolveRelationIdsAfterPatch(
    existingRelationIds,
    patch
  );
  const relationIdsChanged = !areStringArraysEqual(
    existingRelationIds,
    mergedRelationIds
  );

  // Nothing to store: the entity exists, the list is kept, and its ids are
  // the ones the patch asks for.
  if (
    stored !== undefined &&
    storedRelationIds !== undefined &&
    !relationIdsChanged
  ) {
    return;
  }

  const lists = new Map(start.lists);
  lists.set(
    patch.relationPath,
    relationIdsChanged ? mergedRelationIds : existingRelationIds
  );

  // The list is kept on its own from here on, so the fields give the path up.
  const fields = removeValueAtPath(start.fields, patch.relationPath);

  store.writeEntities(patch.bucketKey, [{ id: patch.id, fields, lists }]);
};

/**
 * Removes one entity.
 *
 * 1. The removal is the store port's `removeEntity`: the record and its lists
 *    go, and the id leaves its bucket's order.
 * 2. Nothing else is deleted. What belonged to the entity is removed by the
 *    caller.
 *
 * @param context - The store port and the schema's relations.
 * @param patch - The bucket key and id of the entity.
 * @returns `true` when an entity was removed, `false` when there was none.
 *
 * @example
 * // stored: posts/p1
 * deleteEntityPatch(context, { bucketKey: 'posts', id: 'p1' });
 * // => true
 * deleteEntityPatch(context, { bucketKey: 'posts', id: 'p1' });
 * // => false, already gone
 */
export const deleteEntityPatch = (
  context: GraphWriteContext,
  patch: DeleteEntityPatch
): boolean => {
  const { store } = context;

  return store.removeEntity(patch.bucketKey, patch.id);
};
