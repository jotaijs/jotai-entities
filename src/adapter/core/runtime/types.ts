/**
 * Internal type definitions for the graph adapter runtime.
 *
 * Defines the write primitives, snapshot readers and runtime view.
 */

import type { CrudWriteAccess } from '../../common/crud-utils';
import type { BucketKey } from '../../common/types';
import type {
  GraphBucketMap,
  GraphBucketKey,
  GraphAdapterRuntime,
  GraphRelationIdsInput,
  GraphRelationOpsPatch
} from '../types';

export type GraphAdapterWritePrimitives<
  TBuckets extends GraphBucketMap = GraphBucketMap
> = CrudWriteAccess<TBuckets> & {
  applyRelationOps: <K extends BucketKey<TBuckets>>(
    patch: GraphRelationOpsPatch<TBuckets, K>
  ) => void;
};

export type ReadEntityInput<TBuckets extends GraphBucketMap = GraphBucketMap> =
  {
    bucketKey: GraphBucketKey<TBuckets>;
    id: string;
  };

export type ReadEntityFn<TBuckets extends GraphBucketMap = GraphBucketMap> = <
  K extends GraphBucketKey<TBuckets>
>(
  input: ReadEntityInput<TBuckets> & { bucketKey: K }
) => TBuckets[K] | undefined;

export type ReadRelationIdsFn<
  TBuckets extends GraphBucketMap = GraphBucketMap
> = <K extends GraphBucketKey<TBuckets>>(
  input: GraphRelationIdsInput<TBuckets, K>
) => string[];

export type RuntimeView<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = GraphAdapterRuntime<TBuckets, TResult>;
