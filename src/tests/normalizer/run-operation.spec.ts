import { describe, expect, test } from 'vitest';
import {
  EntitiesError,
  LookupErrorCode,
  OperationName,
  runOperation
} from '../../normalizer/errors';
import { watchErrors } from '../shared/watch-errors';

/**
 * `runOperation` is the one place where the library catches an error:
 *
 * 1. An error of data that the work throws is reported under the name of
 *    the operation, and the call answers `undefined`.
 * 2. Any other error is not caught: it reaches the caller as it was thrown,
 *    and nothing is reported.
 */

describe('runOperation: only an error of data is caught', () => {
  test('an error of data is reported, and the call answers undefined', () => {
    const reported = watchErrors();
    const notStored = new EntitiesError({
      code: LookupErrorCode.NOT_STORED,
      bucket: 'posts',
      id: 'gone'
    });

    const answer = runOperation(OperationName.DENORMALIZE, () => {
      throw notStored;
    });

    expect(answer).toBeUndefined();
    expect(reported).toEqual([
      {
        operation: OperationName.DENORMALIZE,
        message: notStored.message,
        details: notStored.details
      }
    ]);
  });

  test('any other error reaches the caller, and nothing is reported', () => {
    const reported = watchErrors();
    const tooDeep = new RangeError('Maximum call stack size exceeded');

    const run = () =>
      runOperation(OperationName.DENORMALIZE, () => {
        throw tooDeep;
      });

    expect(run).toThrow(tooDeep);
    expect(reported).toEqual([]);
  });
});
