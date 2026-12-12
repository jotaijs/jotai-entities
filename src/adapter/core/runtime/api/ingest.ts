/**
 * Ingest API for the graph adapter.
 *
 * Provides normalized payload ingestion.
 * Handles the initial data loading flow into the graph adapter.
 */

import type { Atom } from 'jotai/vanilla';
import {
  ingestNormalizedPayload,
  type GraphWriteContext
} from '../../../common/normalizer-core-adapter';
import type { IngestPayload } from '../../../common/types';
import type { IngestedPayload } from '../../schema-bound';
import { OperationName, runOperation } from '../../../../normalizer/errors';

/**
 * Ingest entry point that takes any payload shape ingest can process, and
 * hands the payload back with the atom of the adapter's result (see
 * `IngestedPayload`).
 *
 * The adapters of a schema hand this function out as `ingestPayload`, under
 * the payload type of their schema. It is declared this loosely because a
 * payload typed from a schema cannot be shown to match a bucket map at
 * compile time (and does not need to: see `IngestPayload`).
 */
export type IngestPayloadFn<TResult = unknown> = <TPayload extends IngestPayload>(
  payload: TPayload
) => IngestedPayload<TPayload, TResult> | undefined;

/**
 * Builds the ingest entry point of an adapter.
 *
 * 1. One function does the work: it stores the payload through the ingest
 *    rule.
 * 2. It hands the payload back with `resultAtom` added (see
 *    `IngestPayloadFn`).
 *
 * @param input - What the entry point is built from.
 * @param input.writeContext - The store port and the schema's relations,
 *   handed to the ingest rule.
 * @param input.resultAtom - The atom of the adapter's result, handed back
 *   with every payload.
 * @returns The ingest entry point.
 *
 * @example
 * const ingestPayload = buildIngest({
 *   writeContext,
 *   resultAtom: selectors.resultAtom
 * });
 *
 * ingestPayload({
 *   entities: { posts: { p1: { id: 'p1', title: 'Post 1' } } },
 *   result: ['p1']
 * });
 * // => { entities: { posts: { p1: {...} } }, result: ['p1'], resultAtom }
 */
export const buildIngest = <TResult>(input: {
  writeContext: GraphWriteContext;
  resultAtom: Atom<TResult | undefined>;
}): IngestPayloadFn<TResult> => {
  const { writeContext, resultAtom } = input;

  const ingestPayload: IngestPayloadFn<TResult> = payload =>
    runOperation(OperationName.INGEST_PAYLOAD, () => {
      ingestNormalizedPayload(writeContext, payload);

      return { ...payload, resultAtom };
    });

  return ingestPayload;
};
