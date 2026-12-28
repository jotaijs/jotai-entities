/**
 * CRUD API for the graph adapter.
 *
 * Provides entity lifecycle operations: create, read, update, upsert, and remove.
 * Delegates to the shared CRUD utilities with runtime-specific read/write access.
 */

import {
  createCrudUtils,
  type CrudWriteAccess,
  type EntityCrudUtils
} from '../../../common/crud-utils';
import {
  assertEntityRecord,
  assertEntityReference
} from '../../../common/input-rules';
import type { RelationResolver } from '../../../common/schema-relations';
import type { EntityBucketMap } from '../../../common/types';
import { OperationName, runOperation } from '../../../../normalizer/errors';
import type { ReadEntityFn } from '../types';

/**
 * Builds the CRUD API of an adapter.
 *
 * 1. Resolve the bucket plan and check the reference with
 *    `assertEntityReference` before reading `entity` or `partial`.
 * 2. For `create`, `update` and `upsert`, call `assertEntityRecord` before
 *    checking whether the entity exists.
 * 3. If validation fails, `runOperation` reports the error and returns
 *    `undefined`, even when the operation would otherwise return `false`.
 * 4. For valid input, the CRUD utilities read through `readEntity` and
 *    write through the supplied primitives. Merges reuse the list paths
 *    from the validated bucket plan.
 *
 * @example
 * const crud = buildCrud({
 *   readEntity,
 *   writePrimitives,
 *   relationResolver
 * });
 *
 * crud.update({ bucketKey: 'posts', id: 'p1', partial: { title: 'New' } });
 * // => true
 * crud.update({ bucketKey: 'posts', id: '', partial: { title: 'New' } });
 * // => undefined
 * // reported: Bucket "posts": the id must be a non-empty string, got an empty
 * // string.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @param operationContext - The entity reader, write primitives and
 *   relation resolver.
 * @returns `create`, `read`, `update`, `upsert` and `remove`.
 */
export const buildCrud = <TBuckets extends EntityBucketMap>(
  operationContext: {
    readEntity: ReadEntityFn<TBuckets>;
    writePrimitives: CrudWriteAccess<TBuckets>;
    relationResolver: RelationResolver;
  }
): EntityCrudUtils<TBuckets> => {
  const { readEntity, writePrimitives, relationResolver } = operationContext;

  const crud = createCrudUtils<TBuckets>(
    {
      getEntity: (bucketKey, id) => readEntity({ bucketKey, id })
    },
    writePrimitives
  );

  return {
    /**
     * Creates an entity if its id is available in the declared bucket.
     *
     * 1. Validate the bucket key, id and entity record before accessing
     *    the store.
     * 2. Invalid input is reported even if the entity already exists.
     *
     * @param input - The bucket key, id and complete entity.
     * @returns `true` if created, `false` if the entity already exists,
     *   or `undefined` for invalid input.
     */
    create: input =>
      runOperation(OperationName.CRUD_CREATE, () => {
        const plan = relationResolver(input.bucketKey);
        assertEntityReference(plan, input);
        assertEntityRecord(plan, input, input.entity);
        return crud.create(input, plan.listPaths);
      }),

    /**
     * Reads the current snapshot of an entity.
     *
     * 1. A missing entity returns `undefined` without reporting an error.
     * 2. An undeclared bucket or invalid id is reported as an error
     *    before accessing the store.
     *
     * @param input - The bucket key and id of the entity.
     * @returns The entity record, or `undefined` if missing or invalid.
     */
    read: input =>
      runOperation(OperationName.CRUD_READ, () => {
        const plan = relationResolver(input.bucketKey);
        assertEntityReference(plan, input);
        return crud.read(input);
      }),

    /**
     * Updates an entity if it exists in the declared bucket.
     *
     * 1. Validate the bucket key, id and partial record before accessing
     *    the store.
     * 2. Invalid input is reported even if the entity is missing.
     *
     * @param input - The bucket key, id and partial record.
     * @returns `true` if the entity exists, `false` if it is missing,
     *   or `undefined` for invalid input.
     */
    update: input =>
      runOperation(OperationName.CRUD_UPDATE, () => {
        const plan = relationResolver(input.bucketKey);
        assertEntityReference(plan, input);
        assertEntityRecord(plan, input, input.partial);
        return crud.update(input, plan.listPaths);
      }),

    /**
     * Creates an entity if it is missing or updates it if it exists.
     *
     * 1. Validate the bucket key, id and entity record before accessing
     *    the store.
     * 2. A valid input is accepted regardless of whether the entity
     *    already exists.
     *
     * @param input - The bucket key, id and complete entity.
     * @returns `true` for valid input, even when nothing changes,
     *   or `undefined` for invalid input.
     */
    upsert: input =>
      runOperation(OperationName.CRUD_UPSERT, () => {
        const plan = relationResolver(input.bucketKey);
        assertEntityReference(plan, input);
        assertEntityRecord(plan, input, input.partial);
        return crud.upsert(input, plan.listPaths);
      }),

    /**
     * Removes an entity if it exists in the declared bucket.
     *
     * @param input - The bucket key and id of the entity.
     * @returns `true` if removed, `false` if the entity is missing,
     *   or `undefined` if the bucket is undeclared or the id is invalid.
     */
    remove: input =>
      runOperation(OperationName.CRUD_REMOVE, () => {
        const plan = relationResolver(input.bucketKey);
        assertEntityReference(plan, input);
        return crud.remove(input);
      })
  };
};
