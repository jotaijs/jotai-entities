/**
 * Relation operations API for the graph adapter.
 *
 * Provides imperative mutations for relation ID arrays: append, prepend, remove, and replace.
 * Checks that the entity owning the list exists before writing.
 */

import type {
  GraphBucketKey,
  GraphBucketMap,
  GraphRelationIdsWriteInput,
  GraphRelationOpsApi
} from '../../types';
import type { GraphAdapterWritePrimitives, ReadEntityFn } from '../types';
import { assertRelationWriteInput } from '../../../common/input-rules';
import {
  isListRelationPath,
  type RelationResolver
} from '../../../common/schema-relations';
import { OperationName, runOperation } from '../../../../normalizer/errors';
import { hasRelationOwner } from '../utils';

/**
 * Builds the relation operations API of an adapter.
 *
 * 1. All four operations share the same input validation and
 *    underlying relation writer.
 * 2. Each operation supplies its own name to `runOperation` so
 *    reported errors identify the operation that failed.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @param operationContext - The entity reader, write primitives and
 *   relation resolver.
 * @returns The operations to append, prepend, remove and replace ids.
 */
export const buildRelationOps = <TBuckets extends GraphBucketMap>(
  operationContext: {
    readEntity: ReadEntityFn<TBuckets>;
    writePrimitives: GraphAdapterWritePrimitives<TBuckets>;
    relationResolver: RelationResolver;
  }
): GraphRelationOpsApi<TBuckets> => {
  const { readEntity, writePrimitives, relationResolver } = operationContext;

  /**
   * Applies a relation operation to an existing entity.
   *
   * 1. Validate the bucket key, owner id and supplied ids before
   *    accessing the store.
   * 2. Require an existing owner and a relation list declared by
   *    the schema. Ordinary arrays of strings must remain untouched.
   * 3. Append, prepend and remove describe changes to the existing
   *    list. An empty array provides nothing to change.
   * 4. Replace describes the complete desired list. An empty array
   *    therefore clears the existing list.
   *
   * @example
   * // Each operation starts with comments = ['c1', 'c2'].
   * //
   * // Operation    Supplied ids    Result          Return
   * // append       []              ['c1', 'c2']    false
   * // prepend      []              ['c1', 'c2']    false
   * // remove       []              ['c1', 'c2']    false
   * // replace      []              []              true
   *
   * @template K The bucket key that determines the allowed relation paths.
   * @param relationInput - The owner, relation path and supplied ids.
   * @param kind - The operation to apply to the relation list.
   * @returns `true` if the operation was carried out, even when nothing
   *   changes. Returns `false` if a precondition fails.
   * @throws {EntitiesError} If the bucket, owner id or supplied ids are invalid.
   */
  const applyRelationOperation = <K extends GraphBucketKey<TBuckets>>(
    relationInput: GraphRelationIdsWriteInput<TBuckets, K>,
    kind: 'append' | 'prepend' | 'remove' | 'replace'
  ): boolean => {
    const plan = relationResolver(relationInput.bucketKey);
    assertRelationWriteInput(plan, relationInput);

    const { bucketKey, id, relationPath, ids } = relationInput;
    if (kind !== 'replace' && ids.length === 0) {
      return false;
    }

    if (!hasRelationOwner(readEntity, relationInput)) {
      return false;
    }

    if (!isListRelationPath(plan, relationPath)) {
      return false;
    }

    writePrimitives.applyRelationOps({
      kind,
      bucketKey,
      id,
      relationPath,
      ids
    });

    return true;
  };

  const relationOps: GraphRelationOpsApi<TBuckets> = {
    appendIds: input =>
      runOperation(OperationName.RELATION_OPS_APPEND_IDS, () =>
        applyRelationOperation(input, 'append')
      ),
    prependIds: input =>
      runOperation(OperationName.RELATION_OPS_PREPEND_IDS, () =>
        applyRelationOperation(input, 'prepend')
      ),
    removeIds: input =>
      runOperation(OperationName.RELATION_OPS_REMOVE_IDS, () =>
        applyRelationOperation(input, 'remove')
      ),
    replaceIds: input =>
      runOperation(OperationName.RELATION_OPS_REPLACE_IDS, () =>
        applyRelationOperation(input, 'replace')
      )
  };

  return relationOps;
};
