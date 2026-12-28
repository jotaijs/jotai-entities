/**
 * Shared utility functions for the graph adapter runtime.
 */

import type { GraphBucketMap, GraphBucketKey } from '../types';
import type { ReadEntityFn } from './types';

/**
 * Checks whether the entity owning the relation exists.
 * Referenced entities are not checked.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @template K The bucket of the relation owner.
 * @param readEntity - Reads an entity snapshot.
 * @param input - The bucket key and id of the owner.
 * @returns Whether the owner exists.
 */
export const hasRelationOwner = <
  TBuckets extends GraphBucketMap,
  K extends GraphBucketKey<TBuckets>
>(
  readEntity: ReadEntityFn<TBuckets>,
  input: { bucketKey: K; id: string }
): boolean => {
  return readEntity(input) !== undefined;
};
