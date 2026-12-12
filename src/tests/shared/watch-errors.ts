import { onTestFinished } from 'vitest';
import { setErrorReporter } from '../../normalizer/errors';
import type { ErrorDetails, OperationNameType } from '../../normalizer/errors';

/**
 * What was reported of one error.
 *
 * @example
 * const reported: ReportedError = {
 *   operation: OperationName.DENORMALIZE,
 *   message: 'Bucket "posts", id "gone": the id must name a stored entity.',
 *   details: { code: LookupErrorCode.NOT_STORED, bucket: 'posts', id: 'gone' }
 * };
 */
export type ReportedError = {
  /** The public operation that met the error. */
  operation: OperationNameType;
  /** The sentence of the error's code. */
  message: string;
  /** The facts of the error as values, with its code. */
  details: ErrorDetails;
};

/**
 * Sets a reporter that keeps what it is told, for the running test.
 *
 * 1. The list it returns fills as errors are reported: read it after the
 *    call under test.
 * 2. While it is in place, nothing is written to the console.
 * 3. When the test has finished, the reporter from before is put back.
 *
 * @returns The list of what was reported so far, oldest first.
 *
 * @example
 * type Post = { id: string; title: string };
 *
 * const post = schema<Post>().entity('posts');
 * const reported = watchErrors();
 *
 * denormalize('gone', post, { posts: {} });
 * // => undefined
 * // reported => [{
 * //   operation: 'denormalize',
 * //   message: 'Bucket "posts", id "gone": the id must name a stored entity.',
 * //   details: { code: 'notStored', bucket: 'posts', id: 'gone' }
 * // }]
 */
export const watchErrors = (): ReportedError[] => {
  const reported: ReportedError[] = [];

  const restore = setErrorReporter((error, operation) => {
    reported.push({
      operation,
      message: error.message,
      details: error.details
    });
  });

  onTestFinished(restore);

  return reported;
};
