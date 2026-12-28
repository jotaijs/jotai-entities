/**
 * Internal type definitions for the graph adapter runtime.
 *
 * This module contains type-level contracts for write primitives, entity reading,
 * and runtime construction inputs/outputs used by the adapter runtime layer.
 */

import type { RelationResolver } from '../../common/schema-relations';
import type { CrudWriteAccess } from '../../common/crud-utils';
import type { AdapterStore, BucketKey } from '../../common/types';
import type { IngestPayloadFn } from './api/ingest';
import type {
  GraphAdapterHandle,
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

export type BuildGraphRuntimeOutput<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = {
  runtime: GraphAdapterRuntime<TBuckets, TResult>;
  writePrimitives: GraphAdapterWritePrimitives<TBuckets>;
  ingestPayload: IngestPayloadFn<TResult>;
};

/**
 * A graph adapter handle together with the ingest entry point.
 * Internal: the adapters of a schema hand the entry point out under the
 * payload type of their schema.
 */
export type GraphAdapterWithIngest<
  TBuckets extends GraphBucketMap,
  TResult = unknown
> = {
  graph: GraphAdapterHandle<TBuckets, TResult>;
  ingestPayload: IngestPayloadFn<TResult>;
};

export type BuildGraphRuntimeInput = {
  store: AdapterStore;
  /** The relations the bound schema declares. See `GraphWriteContext`. */
  relationResolver: RelationResolver;
};
