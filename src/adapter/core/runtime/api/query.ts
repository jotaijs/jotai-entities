/**
 * Query API for the graph adapter.
 *
 * Provides imperative snapshot read operations for buckets, entities, and relation IDs.
 * Returns plain values (not atoms) for use in non-reactive contexts.
 */

import {
  isListRelationPath,
  type RelationResolver
} from '../../../common/schema-relations';
import type { AdapterStore, BucketRelationPath } from '../../../common/types';
import type {
  GraphBucketMap,
  GraphBucketKey,
  GraphAdapterQueryApi,
  GraphSelectors
} from '../../types';
import type { ReadEntityFn, ReadRelationIdsFn } from '../types';

export type BucketQueryHandle<
  TMap extends GraphBucketMap,
  K extends GraphBucketKey<TMap> = GraphBucketKey<TMap>
> = {
  entityRecord: (id: string) => TMap[K] | undefined;
  relationIdList: (
    id: string,
    relationPath: BucketRelationPath<TMap, K>
  ) => string[];
  idList: () => string[];
};

/**
 * Builds the query API for one store.
 *
 * 1. `bucket(key)` lets you read individual entities, their related
 *    ids and all entity ids in bucket order.
 * 2. `result()` returns the result of the last ingest, independent
 *    of any particular bucket.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @template TResult The type of the normalized root result.
 * @param input - The store, read atoms, snapshot readers and relation resolver.
 * @returns The query API for the bound store.
 */
export const buildQuery = <TBuckets extends GraphBucketMap, TResult>(input: {
  store: AdapterStore;
  readAtoms: GraphSelectors<TBuckets, TResult>;
  readEntity: ReadEntityFn<TBuckets>;
  readRelationIds: ReadRelationIdsFn<TBuckets>;
  relationResolver: RelationResolver;
}): GraphAdapterQueryApi<TBuckets, TResult> => {
  const { store, readAtoms, readEntity, readRelationIds, relationResolver } =
    input;

  const bucketQueryCache: Partial<{
    [K in GraphBucketKey<TBuckets>]: BucketQueryHandle<TBuckets, K>;
  }> = {};

  /**
   * Gets the query handle for one bucket.
   *
   * 1. Reuse the handle when the same key is requested again.
   * 2. Cache the handle. Its methods read the current data on each call.
   *
   * @example
   * getBucketQuery('posts') === getBucketQuery('posts'); // true
   *
   * @template K The bucket key that determines the entity and relation types.
   * @param bucketKey - The bucket queried by this handle.
   * @returns The readers for the bucket's entities, relation lists and ids.
   */
  const getBucketQuery = <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K
  ): BucketQueryHandle<TBuckets, K> => {
    const cachedBucketQuery = bucketQueryCache[bucketKey];
    if (cachedBucketQuery) {
      return cachedBucketQuery;
    }

    const bucketQuery: BucketQueryHandle<TBuckets, K> = {
      entityRecord: id => {
        return readEntity({ bucketKey, id });
      },

      /**
       * Reads the ids of one declared list relation.
       *
       * 1. Both `tags` and `comments` can be string arrays. Only the
       *    schema tells us which one holds related entity ids.
       * 2. Return `[]` for an unknown bucket or an undeclared list path
       *    before reading the store.
       *
       * @param id - The id of the entity that owns the list.
       * @param relationPath - The path of the list in that entity.
       * @returns The related ids, or an empty array if none are available.
       */
      relationIdList: (id, relationPath) => {
        const plan = relationResolver(bucketKey);
        if (!isListRelationPath(plan, relationPath)) {
          return [];
        }

        return readRelationIds({ bucketKey, id, relationPath });
      },

      /**
       * Reads the entity ids in bucket order.
       *
       * @returns A copy of the current id list.
       */
      idList: () => [...store.get(readAtoms.orderAtom(bucketKey))]
    };

    bucketQueryCache[bucketKey] = bucketQuery;
    return bucketQuery;
  };

  const query: GraphAdapterQueryApi<TBuckets, TResult> = {
    /**
     * Stable per-bucket query-handle identity:
     * repeated query.bucket('posts') calls return the same wrapper object.
     *
     * This avoids per-call closure/object allocation churn in hot paths and
     * makes identity-sensitive consumer caching/comparisons deterministic.
     */
    bucket: bucketKey => getBucketQuery(bucketKey),

    /**
     * Reads the current root result from the bound store.
     *
     * @returns The result of the latest ingest, or `undefined` before ingest.
     */
    result: () => store.get(readAtoms.resultAtom)
  };

  return query;
};
