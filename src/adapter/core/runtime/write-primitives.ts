/**
 * Shared write primitive operations for the graph adapter runtime.
 *
 * Provides low-level mutation primitives that delegate to common write operations.
 * These primitives are used by CRUD and relationOps APIs.
 */

import {
  applyEntityMergePatch,
  applyRelationOps,
  deleteEntityPatch,
  type GraphWriteContext
} from '../../common/normalizer-core-adapter';
import type { EntityBucketMap } from '../../common/types';
import type { GraphAdapterWritePrimitives } from './types';

/**
 * Builds the three write primitives the CRUD and relation APIs are made of.
 *
 * 1. Each primitive runs one write rule and returns the rule's boolean to
 *    the caller.
 * 2. Whether something changed is decided by the write rule alone. Nothing
 *    here reads the store before or after a write to find out.
 *
 * @param input - What the primitives are built from.
 * @param input.writeContext - The store port and the schema's relations,
 *   handed to every write rule.
 * @returns `applyEntityMergePatch`, `applyRelationOps` and `deleteEntity`.
 *
 * @example
 * const { applyEntityMergePatch } = buildWritePrimitives({ writeContext });
 *
 * // stored: posts/p1 = { id: 'p1', title: 'Post 1' }
 * applyEntityMergePatch({
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'Post 1' }
 * });
 * // => false
 */
export const buildWritePrimitives = <TBuckets extends EntityBucketMap>(input: {
  writeContext: GraphWriteContext;
}): GraphAdapterWritePrimitives<TBuckets> => {
  const { writeContext } = input;

  return {
    applyEntityMergePatch: patch => applyEntityMergePatch(writeContext, patch),
    applyRelationOps: patch => applyRelationOps(writeContext, patch),
    deleteEntity: patch => deleteEntityPatch(writeContext, patch)
  };
};
