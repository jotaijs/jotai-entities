/**
 * Reactive atom selectors API for the graph adapter.
 *
 * Provides selector atoms for reactive reads of entities, buckets, and relations.
 * These atoms can be used with Jotai's get() to register reactive dependencies.
 */

import type { GraphSelectors } from '../../types';

import type { StorageAtoms } from '../../../common/atom-graph-registry';
import type { RelationResolver } from '../../../common/schema-relations';
import { createLinkedSelectors } from '../../linked-selectors';
import { createGraphSelectors } from '../../selectors';

/**
 * Builds every selector of one adapter.
 *
 * 1. The slice selectors read from the storage atoms without a schema.
 * 2. The selector of linked entities is built on top of them, and reads
 *    the plan of the bound schema to know the relations.
 *
 * @example
 * const relationResolver = createRelationResolver([post]);
 * const selectors = buildSelectors(storageAtoms, relationResolver);
 * selectors.entityAtom('posts', 'p1');       // the stored entity
 * selectors.linkedEntityAtom('posts', 'p1'); // its relations as atoms
 *
 * @param storageAtoms - The two root atoms of the adapter.
 * @param relationResolver - The look-up of a bucket's plan.
 * @returns The selectors of the adapter.
 */
export const buildSelectors = (
  storageAtoms: StorageAtoms,
  relationResolver: RelationResolver
): GraphSelectors => {
  const sliceSelectors = createGraphSelectors(storageAtoms);

  return {
    ...sliceSelectors,
    ...createLinkedSelectors(sliceSelectors, relationResolver)
  };
};
