/**
 * Main orchestrator for building the graph adapter.
 *
 * Assembles all runtime components (selectors, ingest, query, CRUD, relationOps)
 * into a cohesive GraphAdapterHandle ready for use.
 */

import { createStorageAtoms } from '../../common/atom-graph-registry';
import { getValueAtPath } from '../../common/entity-store';
import { prepareJotaiGraphStore } from '../../common/jotai-graph-store';
import type { RelationResolver } from '../../common/schema-relations';
import type { GraphAdapterHandle, GraphBucketMap, GraphSelectors } from '../types';
import {
  dedupeStringArray,
  isStringArray
} from '../../../utils/string-array';
import type { AdapterStore } from '../../common/types';
import { buildWritePrimitives } from './write-primitives';
import {
  buildSelectors,
  buildIngest,
  buildQuery,
  buildCrud,
  buildRelationOps
} from './api';
import type {
  ReadEntityFn,
  ReadRelationIdsFn,
  BuildGraphRuntimeOutput,
  BuildGraphRuntimeInput,
  GraphAdapterWithIngest
} from './types';

/**
 * THE BOUNDARY between the runtime and the caller's types.
 *
 * Everything this function builds is string-keyed: the graph holds plain
 * entity records under plain bucket names, and `result` is whatever the last
 * payload carried. `TBuckets` and `TResult` are the caller's description of
 * that content. They exist only at compile time, so no check at runtime could
 * confirm them.
 *
 * The function is therefore declared twice. The overload is what the rest of
 * the adapter sees; the implementation signature, typed with the default
 * (string-keyed) bucket map, is what the body is checked against. This is the
 * single place where the adapter's bucket and result types are asserted
 * instead of derived. Nothing below it needs a cast.
 *
 * @param input - The Jotai store and the relations the bound schema
 *   declares.
 * @returns The runtime (store, selectors, the atoms for the bucket list and
 *   the last result), the write primitives and the ingest entry point.
 *
 * @example
 * const { writePrimitives, ingestPayload } = buildGraphRuntime<Buckets, Result>({
 *   store: createStore(),
 *   relationResolver: createRelationResolver([postSchema])
 * });
 */
function buildGraphRuntime<TBuckets extends GraphBucketMap, TResult>(
  input: BuildGraphRuntimeInput
): BuildGraphRuntimeOutput<TBuckets, TResult>;
function buildGraphRuntime({
  store,
  relationResolver
}: BuildGraphRuntimeInput): BuildGraphRuntimeOutput {
  // The Jotai side: where values are kept. The write rules reach it only as
  // a store port; the schema stays with the rules.
  const storageAtoms = createStorageAtoms();
  const bindGraphStore = prepareJotaiGraphStore(storageAtoms);
  const graphStore = bindGraphStore(store);
  const selectors = buildSelectors(storageAtoms, relationResolver);
  const writePrimitives = buildWritePrimitives(graphStore);

  const ingestPayload = buildIngest({
    writeContext: { store: graphStore, relationResolver },
    resultAtom: selectors.resultAtom
  });

  const runtime = {
    store,
    entityTypeKeysAtom: selectors.bucketKeysAtom,
    resultAtom: storageAtoms.rootResultAtom,
    selectors
  };

  return {
    runtime,
    writePrimitives,
    ingestPayload
  };
}

/**
 * Builds the adapter handle and, next to it, the ingest entry point.
 * Internal: the adapters of a schema hand the entry point out as
 * `ingestPayload`, under the payload type of their schema. The handle itself
 * has no ingest.
 */
export function buildGraphAdapterWithIngest<
  TBuckets extends GraphBucketMap,
  TResult = unknown
>(input: BuildGraphRuntimeInput): GraphAdapterWithIngest<TBuckets, TResult> {
  const runtimeBuild = buildGraphRuntime<TBuckets, TResult>({
    store: input.store,
    relationResolver: input.relationResolver
  });

  const { runtime, writePrimitives, ingestPayload } = runtimeBuild;

  /**
   * Internal imperative entity snapshot reader.
   * Do not use this helper in selector derivations (`get(...)` paths).
   */
  const readEntity: ReadEntityFn<TBuckets> = input => {
    return runtime.store.get(
      runtime.selectors.entityAtom(input.bucketKey, input.id)
    );
  };

  const { relationResolver } = input;
  const operationContext = { readEntity, writePrimitives, relationResolver };
  const crud = buildCrud(operationContext);
  const relationOps = buildRelationOps(operationContext);
  const query = buildStoreQuery(
    runtime.store,
    runtime.selectors,
    readEntity,
    relationResolver
  );

  const graph: GraphAdapterHandle<TBuckets, TResult> = {
    store: runtime.store,
    query,
    selectors: runtime.selectors,
    crud,
    relationOps
  };

  return { graph, ingestPayload };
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
 * @param readAtoms - The selectors for this store.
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
