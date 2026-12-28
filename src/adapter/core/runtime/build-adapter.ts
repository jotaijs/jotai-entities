/**
 * Main orchestrator for building the graph adapter.
 *
 * Assembles all runtime components (selectors, ingest, query, CRUD, relationOps)
 * into a cohesive GraphAdapterHandle ready for use.
 */

import {
  createStorageAtoms,
  type AtomAccess
} from '../../common/atom-graph-registry';
import { getValueAtPath } from '../../common/entity-store';
import { prepareJotaiGraphStore } from '../../common/jotai-graph-store';
import type { RelationResolver } from '../../common/schema-relations';
import type { GraphStore } from '../../common/store-port';
import type { AdapterStore } from '../../common/types';
import type { GraphBucketMap, GraphSelectors } from '../types';
import { dedupeStringArray, isStringArray } from '../../../utils/string-array';
import { buildWritePrimitives } from './write-primitives';
import {
  buildSelectors,
  buildIngest,
  buildQuery,
  buildCrud,
  buildRelationOps
} from './api';
import type { ReadEntityFn, ReadRelationIdsFn } from './types';

/**
 * Prepares the read and write operations of a graph.
 *
 * 1. Both use the same storage atoms so that selectors observe
 *    the values written through the graph store.
 * 2. Create the private action atoms, selector factories and their
 *    caches once during graph preparation.
 * 3. Individual selectors are created on demand and reused for
 *    subsequent requests while their atom definitions remain alive.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @template TResult The type of the normalized root result.
 * @param relationResolver - The schema's relations for linked reads.
 * @returns The graph store binding function and the read atoms.
 */
function prepareJotaiGraph<TBuckets extends GraphBucketMap, TResult>(
  relationResolver: RelationResolver
): {
  bindGraphStore: (atomAccess: AtomAccess) => GraphStore;
  readAtoms: GraphSelectors<TBuckets, TResult>;
};
function prepareJotaiGraph(relationResolver: RelationResolver) {
  const storageAtoms = createStorageAtoms();
  const bindGraphStore = prepareJotaiGraphStore(storageAtoms);
  const readAtoms = buildSelectors(storageAtoms, relationResolver);

  return { bindGraphStore, readAtoms };
}

/**
 * Prepares a graph for use through a Jotai store or inside a
 * synchronous Jotai action.
 *
 * 1. `forStore` provides the graph operations and snapshot queries
 *    for a given store. Each standalone write can notify subscribers
 *    independently.
 * 2. `forAtomAccess` allows graph operations to participate in an
 *    existing Jotai action. Multiple graph operations and other atom
 *    updates can then share a single write. Subscribers observe the
 *    final state when the action completes.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @template TResult The type of the normalized root result.
 * @param relationResolver - Resolves bucket plans for this graph's schema.
 * @returns The read atoms and the functions for binding graph operations.
 */
export function prepareJotaiRuntime<TBuckets extends GraphBucketMap, TResult>(
  relationResolver: RelationResolver
) {
  const { bindGraphStore, readAtoms } = prepareJotaiGraph<TBuckets, TResult>(
    relationResolver
  );

  /**
   * Allows graph operations to participate in an existing Jotai action
   * without requiring a direct reference to the store.
   *
   * 1. `forStore` passes the store directly and reuses the returned
   *    operations for the lifetime of the handle.
   * 2. Inside a synchronous action, Jotai supplies `get` and `set`.
   *    Passing them here ensures that graph operations use the store
   *    executing the action and see changes made earlier in that action.
   * 3. Each call creates a new storage binding, CRUD API, relation API
   *    and ingest function. Bind once per action invocation and reuse
   *    the returned operations throughout that action.
   *
   * @example
   * // The post already exists.
   * const editingAtom = atom(true);
   *
   * const saveAtom = atom(null, (get, set, title: string) => {
   *   const { crud } = forAtomAccess({ get, set });
   *
   *   const saved = crud.update({
   *     bucketKey: 'posts',
   *     id: 'p1',
   *     partial: { title }
   *   });
   *
   *   if (saved) {
   *     set(editingAtom, false);
   *   }
   *
   *   return saved;
   * });
   *
   * // Execute the action in this store.
   * store.set(saveAtom, 'New title');
   *
   * @param atomAccess - The store or the current action's `get` and `set`.
   * @returns The snapshot reader, CRUD methods, relation operations and ingest.
   */
  function forAtomAccess(atomAccess: AtomAccess) {
    /**
     * Reads the current state of an entity.
     *
     * 1. Inside an action, reads and writes must use the same store.
     *    The `get` and `set` supplied by Jotai ensure this.
     * 2. Inside derived atoms, use their own `get` to read the entity
     *    atom directly so Jotai can track changes.
     *
     * @example
     * // The post does not exist yet.
     * const saveAtom = atom(null, (get, set) => {
     *   const { ingestPayload, crud } = forAtomAccess({ get, set });
     *
     *   ingestPayload({
     *     entities: {
     *       posts: { p1: { id: 'p1', title: 'Draft' } }
     *     },
     *     result: ['p1']
     *   });
     *
     *   // Before updating, `crud.update` calls `readEntity`.
     *   // It finds the post we just created.
     *   return crud.update({
     *     bucketKey: 'posts',
     *     id: 'p1',
     *     partial: { title: 'Saved' }
     *   });
     * });
     *
     * store.set(saveAtom); // true
     *
     * @param input - The bucket key and id of the requested entity.
     * @returns The current record with its lists, or `undefined` if missing.
     */
    const readEntity: ReadEntityFn<TBuckets> = ({ bucketKey, id }) =>
      atomAccess.get(readAtoms.entityAtom(bucketKey, id));

    // All writes share this graph store for the lifetime of the binding.
    // Jotai's get and set stay inside the binding.
    const graphStore = bindGraphStore(atomAccess);
    const writePrimitives = buildWritePrimitives<TBuckets>(graphStore);
    const operationContext = { readEntity, writePrimitives, relationResolver };
    const crud = buildCrud(operationContext);
    const relationOps = buildRelationOps(operationContext);
    const ingestPayload = buildIngest({
      writeContext: { store: graphStore, relationResolver },
      resultAtom: readAtoms.resultAtom
    });
    return { readEntity, crud, relationOps, ingestPayload };
  }

  /**
   * Creates a graph handle for the supplied Jotai store.
   *
   * 1. Called once during adapter creation. All subsequent operations
   *    and queries reuse the same binding.
   * 2. Handles created from the same prepared graph share selector
   *    atoms. Each store maintains its own values and subscriptions.
   *
   * @param store - The store used for all reads and writes.
   * @returns The graph handle and its `ingestPayload` function.
   */
  function forStore(store: AdapterStore) {
    const { readEntity, crud, relationOps, ingestPayload } =
      forAtomAccess(store);
    const query = buildStoreQuery(
      store,
      readAtoms,
      readEntity,
      relationResolver
    );

    return {
      graph: { store, query, selectors: readAtoms, crud, relationOps },
      ingestPayload
    };
  }

  return { readAtoms, forAtomAccess, forStore };
}

/**
 * Builds the graph's snapshot queries for a bound store.
 *
 * 1. Each read returns the current value without subscribing to changes.
 * 2. After a write, call the same method again on the existing query
 *    handle to obtain the latest value.
 * 3. To receive updates automatically, subscribe to the corresponding
 *    selector atom.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @template TResult The type of the normalized root result.
 * @param store - The store used for snapshot reads.
 * @param readAtoms - The selectors shared by the graph's bindings.
 * @param readEntity - Reads a complete entity from this store.
 * @param relationResolver - Looks up the declared list paths for a bucket.
 * @returns The store's bucket queries and result reader.
 */
function buildStoreQuery<TBuckets extends GraphBucketMap, TResult>(
  store: AdapterStore,
  readAtoms: GraphSelectors<TBuckets, TResult>,
  readEntity: ReadEntityFn<TBuckets>,
  relationResolver: RelationResolver
) {
  /**
   * Reads the current ids of a declared list relation.
   *
   * 1. The caller has already checked the relation path against the schema.
   * 2. An empty stored list is a valid result. Only when the list is
   *    missing do we fall back to the entity field and remove duplicate ids.
   * 3. For reactive reads, use `relationIdListAtom` directly.
   *
   * @param input - The bucket, entity id and declared list path.
   * @returns The current ids, or an empty array when none are available.
   */
  const readRelationIds: ReadRelationIdsFn<TBuckets> = (input): string[] => {
    const relationIds = store.get(
      readAtoms.relationIdListAtom(
        input.bucketKey,
        input.id,
        input.relationPath
      )
    );

    if (Array.isArray(relationIds)) {
      return relationIds;
    }

    const entity = readEntity(input);
    if (!entity) {
      return [];
    }

    const fallbackPathValue = getValueAtPath(entity, input.relationPath);
    if (!isStringArray(fallbackPathValue)) {
      return [];
    }

    return dedupeStringArray(fallbackPathValue);
  };

  return buildQuery({
    store,
    readAtoms,
    readEntity,
    readRelationIds,
    relationResolver
  });
}
