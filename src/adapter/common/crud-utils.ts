import type {
  BucketKey,
  DeleteEntityPatch,
  EntityBucketMap,
  EntityMergePatch,
  EntityRecord
} from './types';

/**
 * The writes on single entities, `create`, `upsert` and `update`, and what
 * each is called with.
 *
 * | Call     | Takes  | No entity under the id  | An entity under the id  |
 * | -------- | ------ | ----------------------- | ----------------------- |
 * | `create` | whole  | stores it               | writes nothing          |
 * |          |        | => `true`               | => `false`              |
 * | `upsert` | whole  | stores it               | merges it               |
 * |          |        | => `true`               | => `true`               |
 * | `update` | a part | writes nothing          | writes over it          |
 * |          |        | => `false`              | => `true`               |
 *
 * `create` takes the entity in `entity`, `upsert` and `update` in
 * `partial`.
 *
 * The examples below use this schema:
 *
 * ```ts
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments', { author: user });
 * const { graph } = createGraphAdapter({ store, schema: [comment] });
 * // A comment is stored as { id: string; body: string; author: string }.
 * ```
 *
 * `create` stores a new entity:
 *
 * 1. It writes only where no entity is stored under the id, so there is
 *    nothing a part could be a part of: it asks for the whole entity.
 * 2. Where an entity is stored under the id, nothing is written: the
 *    stored entity stays as it is, and the answer is `false`.
 *
 * ```ts
 * graph.crud.create({
 *   bucketKey: 'comments', id: 'c3', entity: { body: 'third', author: 'u1' }
 * });
 * // => true; comments/c3 = { id: 'c3', body: 'third', author: 'u1' }
 *
 * graph.crud.create({
 *   bucketKey: 'comments', id: 'c3', entity: { body: 'again', author: 'u1' }
 * });
 * // => false; comments/c3 stays { id: 'c3', body: 'third', author: 'u1' }
 *
 * graph.crud.create({
 *   bucketKey: 'comments', id: 'c4', entity: { body: 'fourth' }
 * });
 * // refused by the type: Property 'author' is missing
 * ```
 *
 * `upsert` creates or updates an entity.
 *
 * 1. If the entity is missing, `upsert` creates it. Like `create`, it
 *    requires the whole entity.
 * 2. If the entity exists, `upsert` merges the supplied fields into it.
 *    It keeps omitted optional fields and replaces supplied lists in full.
 * 3. Both cases return `true`, even when the stored values stay the same.
 *
 * ```ts
 * graph.crud.upsert({
 *   bucketKey: 'comments', id: 'c3', partial: { body: 'third', author: 'u2' }
 * });
 * // => true — existing comment updated
 * //    comments/c3 = { id: 'c3', body: 'third', author: 'u2' }
 *
 * graph.crud.upsert({
 *   bucketKey: 'comments', id: 'c5', partial: { body: 'fifth', author: 'u1' }
 * });
 * // => true — new comment created
 * //    comments/c5 = { id: 'c5', body: 'fifth', author: 'u1' }
 * ```
 *
 * `update` writes a part over a stored entity:
 *
 * 1. It takes a part: any field may be left out. The fields of the call are
 *    written over the stored ones, and a list is replaced as a whole.
 * 2. It writes only where an entity is stored under the id. Where none is,
 *    nothing is written and the answer is `false`: a part alone is not an
 *    entity.
 *
 * ```ts
 * graph.crud.update({
 *   bucketKey: 'comments', id: 'c3', partial: { body: 'edited' }
 * });
 * // => true; comments/c3 = { id: 'c3', body: 'edited', author: 'u2' }
 *
 * graph.crud.update({
 *   bucketKey: 'comments', id: 'c9', partial: { body: 'edited' }
 * });
 * // => false; nothing is written
 * ```
 *
 * Rules for all three calls:
 *
 * 1. The `id` may be left out of the entity or the part, as in every
 *    example above. It is taken from the call.
 * 2. A key the entity type does not have is refused by the type, when the
 *    object is written out in the call. An object held in a variable is not
 *    checked for keys it has in addition: TypeScript checks extra keys only
 *    on an object written out in place.
 *
 *    ```ts
 *    graph.crud.update({
 *      bucketKey: 'comments', id: 'c3', partial: { bdy: 'edited' }
 *    });
 *    // refused by the type: Did you mean to write 'body'?
 *
 *    const edit = { body: 'edited', bdy: 'x' };
 *    graph.crud.update({ bucketKey: 'comments', id: 'c3', partial: edit });
 *    // => true; bdy is stored on comments/c3
 *    ```
 *
 * 3. A bucket name that can be one of several buckets, such as a parameter
 *    typed `'comments' | 'users'`, is held against each of them: the input
 *    has to fit every bucket the name can be.
 *
 *    ```ts
 *    function edit(bucketKey: 'comments' | 'users') {
 *      graph.crud.update({
 *        bucketKey, id: 'c3', partial: { body: 'edited' }
 *      });
 *      // refused by the type: a user has no body
 *    }
 *    ```
 */

export type CrudEntityRef<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
};

/**
 * A whole entity, as `create` and `upsert` take it: every field the entity
 * type requires, as it is stored, so a read can hand it out under its type.
 *
 * 1. `Omit<TBuckets[K], 'id'>`: every field but the id.
 * 2. `Partial<TBuckets[K]>`: the id may be given, with its type. A part is
 *    also what a write takes (`EntityMergePatch`), so the compiler sees that
 *    the entity can be handed on to it.
 *
 * Type parameters:
 * - `TBuckets`: the bucket map
 * - `K`: the name of the bucket
 */
type WholeEntity<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets>
> = Omit<TBuckets[K], 'id'> & Partial<TBuckets[K]>;

/**
 * What `crud.create` is called with: the bucket, the id of the new entity,
 * and the entity, whole (`WholeEntity`).
 *
 * 1. It stores a new entity only.
 * 2. Where an entity is stored under the id, it writes nothing and answers
 *    `false`.
 *
 * The top of this file compares `create`, `upsert` and `update`.
 */
export type CrudCreateInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  [Bucket in K]: CrudEntityRef<TBuckets, Bucket> & {
    entity: WholeEntity<TBuckets, Bucket>;
  };
}[K];

/**
 * What `crud.upsert` is called with: the bucket, the id of the entity, and
 * the entity, whole (`WholeEntity`).
 *
 * 1. Where no entity is stored under the id, it stores the entity, as
 *    `create` does.
 * 2. Where one is stored, it writes over it: an optional field the call
 *    leaves out is kept, and a list is replaced as a whole.
 * 3. It returns `true` in both cases.
 *
 * The top of this file compares `create`, `upsert` and `update`.
 */
export type CrudUpsertInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  [Bucket in K]: CrudEntityRef<TBuckets, Bucket> & {
    partial: WholeEntity<TBuckets, Bucket>;
  };
}[K];

/**
 * What `crud.update` is called with: the bucket, the id of a stored entity,
 * and a part of it.
 *
 * 1. Any field may be left out. The fields of the call are written over
 *    the stored ones, and a list is replaced as a whole.
 * 2. Where no entity is stored under the id, it writes nothing and answers
 *    `false`.
 *
 * The top of this file compares `create`, `upsert` and `update`.
 */
export type CrudUpdateInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  [Bucket in K]: CrudEntityRef<TBuckets, Bucket> & {
    partial: Partial<TBuckets[Bucket]>;
  };
}[K];

export type CrudDeleteInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = DeleteEntityPatch<TBuckets, K>;

type CrudReadAccess<TBuckets extends EntityBucketMap> = {
  getEntity: <K extends BucketKey<TBuckets>>(
    bucketKey: K,
    id: string
  ) => TBuckets[K] | undefined;
};

export type CrudWriteAccess<TBuckets extends EntityBucketMap> = {
  applyEntityMergePatch: <K extends BucketKey<TBuckets>>(
    patch: EntityMergePatch<TBuckets, K>,
    listPaths: readonly string[]
  ) => void;
  deleteEntity: <K extends BucketKey<TBuckets>>(
    patch: DeleteEntityPatch<TBuckets, K>
  ) => boolean;
};

/**
 * The writes on single entities, and `read`.
 *
 * What a write answers is whether it was carried out:
 *
 * | Call     | Is carried out when       | Answer                         |
 * | -------- | ------------------------- | ------------------------------ |
 * | `create` | the entity does not exist | `true`, otherwise `false`      |
 * | `update` | the entity exists         | `true`, otherwise `false`      |
 * | `upsert` | for every valid input     | `true`                         |
 * | `remove` | the entity exists         | `true`, otherwise `false`      |
 *
 * 1. `false` says the call was not carried out. Nothing was written.
 * 2. The answer does not say whether stored data changed. A write equal to
 *    what is stored is carried out and answers `true`; the entity keeps its
 *    reference and its atoms notify nobody.
 * 3. A call that breaks an input rule is reported and answers `undefined`
 *    (`TRejected`). It does not answer `false`.
 *
 * @example
 * // stored: posts/p1 = { id: 'p1', title: 'Hello' }
 * crud.update({ bucketKey: 'posts', id: 'p1', partial: { title: 'Hello' } });
 * // => true: carried out, and nothing changed
 * crud.update({ bucketKey: 'posts', id: 'p9', partial: { title: 'Hello' } });
 * // => false: posts/p9 does not exist
 * crud.upsert({ bucketKey: 'posts', id: 'p9', partial: { title: 'New' } });
 * // => true
 */
export type EntityCrudUtils<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  // The adapter returns `undefined` when a write fails input validation.
  TRejected = undefined
> = {
  create: <K extends BucketKey<TBuckets>>(
    input: CrudCreateInput<TBuckets, K>
  ) => boolean | TRejected;

  /**
   * Imperative snapshot read for one entity.
   *
   * Important:
   * - This does not register reactive Jotai dependencies.
   * - Use selector atoms for reactive reads in derived/UI paths.
   */
  read: <K extends BucketKey<TBuckets>>(
    input: CrudEntityRef<TBuckets, K>
  ) => TBuckets[K] | undefined;
  update: <K extends BucketKey<TBuckets>>(
    input: CrudUpdateInput<TBuckets, K>
  ) => boolean | TRejected;
  upsert: <K extends BucketKey<TBuckets>>(
    input: CrudUpsertInput<TBuckets, K>
  ) => boolean | TRejected;
  remove: <K extends BucketKey<TBuckets>>(
    input: CrudDeleteInput<TBuckets, K>
  ) => boolean | TRejected;
};

/**
 * The record a `crud` write stores: the record of the call, carrying the id
 * of the call.
 *
 * 1. A record without an `id` gets the id of the call. The caller does not
 *    have to repeat it inside the record.
 * 2. A record that already carries the id is passed on as it is, the same
 *    object.
 * 3. The record is not checked here. The entry point has checked that it
 *    carries no other id (`assertRecordId`) before it calls a write.
 * 4. The record comes back under the type it came in with: the whole entity
 *    of `create` and `upsert`, the part of `update`.
 *
 * Type parameters:
 * - `TRecord`: the type of the record of the call
 *
 * @param id The id of the call (`input.id`).
 * @param input The record passed to `create`, `update` or `upsert`.
 * @returns The record, carrying `id`.
 *
 * @example
 * ensureIdImmutability('p1', { title: 'Hello' });
 * // { title: 'Hello', id: 'p1' }
 * ensureIdImmutability('p1', { id: 'p1', title: 'Hello' });
 * // the same object
 */
const ensureIdImmutability = <TRecord extends EntityRecord>(
  id: string,
  input: TRecord
): TRecord => {
  if (input.id === id) {
    return input;
  }

  return {
    ...input,
    id
  };
};

/**
 * Creates the internal CRUD operations for a graph.
 *
 * 1. The caller validates each input against the schema before
 *    invoking these operations.
 * 2. `create`, `update` and `upsert` reuse the declared list paths
 *    from validation so the merge requires no additional schema lookup.
 *
 * @template TBuckets The entity types indexed by bucket key.
 * @param readAccess - Reads entity snapshots from the graph.
 * @param writeAccess - Merges and removes entities from the graph.
 * @returns The CRUD operations for validated input.
 */
export const createCrudUtils = <TBuckets extends EntityBucketMap>(
  readAccess: CrudReadAccess<TBuckets>,
  writeAccess: CrudWriteAccess<TBuckets>
) => {
  return {
    /**
     * Creates an entity only when its id is available in the bucket.
     *
     * If the id is already in use, the merge is skipped to preserve
     * the existing entity and its relations.
     *
     * @template K The bucket key that determines the entity type.
     * @param input - The validated reference and complete entity.
     * @param listPaths - The declared list relation paths of the bucket.
     * @returns `true` if created, `false` if the entity already exists.
     */
    create: <K extends BucketKey<TBuckets>>(
      input: CrudCreateInput<TBuckets, K>,
      listPaths: readonly string[]
    ) => {
      const existingEntity = readAccess.getEntity(input.bucketKey, input.id);
      if (existingEntity) {
        return false;
      }

      writeAccess.applyEntityMergePatch(
        {
          bucketKey: input.bucketKey,
          id: input.id,
          partial: ensureIdImmutability(input.id, input.entity)
        },
        listPaths
      );

      return true;
    },

    read: <K extends BucketKey<TBuckets>>(
      input: CrudEntityRef<TBuckets, K>
    ) => {
      return readAccess.getEntity(input.bucketKey, input.id);
    },

    /**
     * Updates an entity only when it already exists in the bucket.
     *
     * If the entity is missing, the merge is skipped to prevent
     * creating an incomplete entity from a partial record.
     *
     * @template K The bucket key that determines the entity type.
     * @param input - The validated reference and partial record.
     * @param listPaths - The declared list relation paths of the bucket.
     * @returns `true` if the entity exists, even when its values remain
     *   unchanged. Returns `false` if the entity is missing.
     */
    update: <K extends BucketKey<TBuckets>>(
      input: CrudUpdateInput<TBuckets, K>,
      listPaths: readonly string[]
    ) => {
      const existingEntity = readAccess.getEntity(input.bucketKey, input.id);
      if (!existingEntity) {
        return false;
      }

      writeAccess.applyEntityMergePatch(
        {
          bucketKey: input.bucketKey,
          id: input.id,
          partial: ensureIdImmutability(input.id, input.partial)
        },
        listPaths
      );

      return true;
    },

    /**
     * Creates an entity if it is missing or updates it if it exists.
     *
     * 1. If the entity is missing, create it from the supplied record.
     * 2. If the entity exists, update the supplied fields and keep
     *    the omitted fields unchanged.
     *
     * @template K The bucket key that determines the entity type.
     * @param input - The validated reference and complete entity.
     * @param listPaths - The declared list relation paths of the bucket.
     * @returns `true` in both cases, even when nothing changes.
     */
    upsert: <K extends BucketKey<TBuckets>>(
      input: CrudUpsertInput<TBuckets, K>,
      listPaths: readonly string[]
    ) => {
      writeAccess.applyEntityMergePatch(
        {
          bucketKey: input.bucketKey,
          id: input.id,
          partial: ensureIdImmutability(input.id, input.partial)
        },
        listPaths
      );

      return true;
    },

    remove: <K extends BucketKey<TBuckets>>(
      input: CrudDeleteInput<TBuckets, K>
    ) => {
      return writeAccess.deleteEntity(input);
    }
  };
};
