/**
 * Shared write primitive operations for the graph adapter runtime.
 *
 * Provides low-level mutation primitives that delegate to common write operations.
 * These primitives are used by CRUD and relationOps APIs.
 */

import {
  applyEntityMergePatch,
  applyRelationOps,
  deleteEntityPatch
} from '../../common/normalizer-core-adapter';
import type { GraphStore } from '../../common/store-port';
import type { EntityBucketMap } from '../../common/types';
import type { GraphAdapterWritePrimitives } from './types';

/**
 * Binds the write operations to a single graph store.
 *
 * 1. CRUD and relation operations share the same store without
 *    having to pass it on every call.
 * 2. The caller validates the input and supplies the declared
 *    relation paths required by each operation.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @param store - The graph store for the current handle or action.
 * @returns The bound entity and relation write operations.
 */
export const buildWritePrimitives = <TBuckets extends EntityBucketMap>(
  store: GraphStore
): GraphAdapterWritePrimitives<TBuckets> => ({
  applyEntityMergePatch: (patch, listPaths) =>
    applyEntityMergePatch(store, patch, listPaths),

  applyRelationOps: patch => applyRelationOps(store, patch),

  deleteEntity: patch => deleteEntityPatch(store, patch)
});
