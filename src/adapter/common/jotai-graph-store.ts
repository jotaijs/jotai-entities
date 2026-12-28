import { atom, type Getter, type Setter } from 'jotai/vanilla';
import {
  findEntityAtoms,
  removeEntity,
  type StorageAtoms,
  type AtomAccess,
  type BucketAtom,
  type BucketEntities,
  type EntityAtoms,
  type EntityRelationMap,
  type RelationIdsAtom
} from './atom-graph-registry';
import { createBatchedWrite } from './create-batched-write';
import type {
  BucketWrite,
  EntityLists,
  EntityWrite,
  GraphStore,
  IngestWrite
} from './store-port';
import type { EntityRecord } from './types';

/** The entities of a bucket that holds none. Shared and never written to. */
const NO_ENTITIES: BucketEntities = new Map<string, EntityAtoms>();

/**
 * What a new atom holds before its first value is set.
 *
 * An atom keeps its initial value for as long as the atom lives (`atom.init`),
 * also after another value was set. An atom created WITH its data would
 * therefore pin that first value in memory: the first record of an entity
 * through every later update, and the first map of a bucket, with every
 * entity in it, after those entities were removed. So every data atom is
 * created with one of these shared, empty values, and its data is set
 * straight afterwards, inside the same write. Nobody ever reads them.
 */
const NO_FIELDS: EntityRecord = Object.freeze({});
const NO_LIST_IDS: string[] = [];
Object.freeze(NO_LIST_IDS);
const NO_LIST_ATOMS: EntityRelationMap = new Map<string, RelationIdsAtom>();

/**
 * Creates the atom of one list and sets its ids.
 *
 * @param set - The `set` of the write this belongs to.
 * @param ids - The ids the list starts with.
 * @returns The atom of the list, holding `ids`.
 */
const createListAtom = (set: Setter, ids: string[]): RelationIdsAtom => {
  const listAtom = atom<string[]>(NO_LIST_IDS);
  set(listAtom, ids);

  return listAtom;
};

/**
 * Creates the atoms of a new entity.
 *
 * 1. Every atom is created empty and set straight afterwards, so that none
 *    of them pins its first value (see `NO_FIELDS`).
 *
 * @param set - The `set` of the write this belongs to.
 * @param write - The fields and the lists the entity starts with.
 * @returns A fields atom holding the fields, and a lists atom holding one
 *   new atom per list.
 *
 * @example
 * createEntityAtoms(set, {
 *   id: 'p1',
 *   fields: { id: 'p1', title: 'Post 1' },
 *   lists: new Map([['comments', ['c1']]])
 * });
 * // => { fieldsAtom → { id: 'p1', title: 'Post 1' },
 * //      listsAtom  → Map { 'comments' => <atom of ['c1']> } }
 */
const createEntityAtoms = (set: Setter, write: EntityWrite): EntityAtoms => {
  const listAtoms: EntityRelationMap = new Map<string, RelationIdsAtom>();
  for (const [name, ids] of write.lists) {
    listAtoms.set(name, createListAtom(set, ids));
  }

  const fieldsAtom = atom<EntityRecord>(NO_FIELDS);
  set(fieldsAtom, write.fields);

  const listsAtom = atom<EntityRelationMap>(NO_LIST_ATOMS);
  set(listsAtom, listAtoms);

  return { fieldsAtom, listsAtom };
};

/**
 * Makes the list atoms of an entity that exists match `lists`.
 *
 * 1. An existing list atom is set only when the given array is a different
 *    reference from the one it holds.
 * 2. A new list name gets a new atom; a name missing from `lists` loses its
 *    atom.
 * 3. The map in the entity's lists atom is replaced only when a name was
 *    added or dropped. A change of ids alone leaves that map as it is.
 *
 * @param get - The `get` of the write this belongs to.
 * @param set - The `set` of the write this belongs to.
 * @param entityAtoms - The atoms of the entity.
 * @param lists - The complete set of lists the entity should have.
 * @returns Nothing.
 *
 * @example
 * // listsAtom holds Map { 'comments' => atom(['c1']) }
 * writeEntityLists(get, set, entityAtoms, new Map([['comments', ['c1', 'c2']]]));
 * // The 'comments' atom now holds ['c1', 'c2']; the map in listsAtom is the
 * // same object as before, because no name was added or dropped.
 */
const writeEntityLists = (
  get: Getter,
  set: Setter,
  entityAtoms: EntityAtoms,
  lists: EntityLists
): void => {
  const currentListAtoms = get(entityAtoms.listsAtom);

  // Copied on the first change only: the map is replaced when the set of
  // names changes, and left alone when only ids change.
  let nextListAtoms = currentListAtoms;

  for (const [name, ids] of lists) {
    const listAtom = nextListAtoms.get(name);

    if (!listAtom) {
      if (nextListAtoms === currentListAtoms) {
        nextListAtoms = new Map(currentListAtoms);
      }
      nextListAtoms.set(name, createListAtom(set, ids));
      continue;
    }

    if (!Object.is(get(listAtom), ids)) {
      set(listAtom, ids);
    }
  }

  for (const name of currentListAtoms.keys()) {
    if (lists.has(name)) {
      continue;
    }

    if (nextListAtoms === currentListAtoms) {
      nextListAtoms = new Map(currentListAtoms);
    }
    nextListAtoms.delete(name);
  }

  if (nextListAtoms !== currentListAtoms) {
    set(entityAtoms.listsAtom, nextListAtoms);
  }
};

/**
 * Prepares the Jotai storage operations for one graph.
 *
 * 1. An atom defines how to read or write a value. The value itself
 *    belongs to the Jotai store in which the atom is used.
 * 2. Prepare the private action atoms once. Every binding reuses
 *    these definitions together with the same root atoms.
 * 3. Each store maintains its own bucket map, entity data and
 *    subscriptions. Writing to one store leaves the others untouched.
 * 4. Operations can also be bound to the `get` and `set` of a
 *    synchronous Jotai action for the duration of that action.
 *
 * @example
 * // Prepare the atom definitions once.
 * const storageAtoms = createStorageAtoms();
 * const bindGraphStore = prepareJotaiGraphStore(storageAtoms);
 *
 * // Bind the same prepared operations to two independent stores.
 * const storeA = createStore();
 * const storeB = createStore();
 *
 * const graphA = bindGraphStore(storeA);
 * const graphB = bindGraphStore(storeB);
 *
 * graphA.writeEntities('posts', [
 *   {
 *     id: 'p1',
 *     fields: { id: 'p1', title: 'Hello' },
 *     lists: new Map()
 *   }
 * ]);
 *
 * // The exact same atom definition has a different value in each store.
 * const { bucketsAtom } = storageAtoms;
 *
 * storeA.get(bucketsAtom).has('posts'); // true
 * storeB.get(bucketsAtom).has('posts'); // false
 *
 * graphA.readEntity('posts', 'p1'); // { id: 'p1', title: 'Hello' }
 * graphB.readEntity('posts', 'p1'); // undefined
 *
 * @param storageAtoms - The root atoms shared by all bindings of the graph.
 * @returns A function that binds the prepared operations to a store or action.
 */
export const prepareJotaiGraphStore = (
  storageAtoms: StorageAtoms
) => {
  /**
   * Reads the fields of one entity from their atom.
   *
   * @param get - The getter of the bound store or action.
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The stored fields, or `undefined` when the entity is not stored.
   */
  const readEntityFields = (
    get: Getter,
    bucketKey: string,
    id: string
  ): EntityRecord | undefined => {
    const entityAtoms = findEntityAtoms(get, storageAtoms, bucketKey, id);

    return entityAtoms ? get(entityAtoms.fieldsAtom) : undefined;
  };

  /**
   * Reads the lists of one entity from their atoms.
   *
   * @param get - The getter of the bound store or action.
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The stored arrays by list name, or `undefined` when the entity
   *   is not stored.
   */
  const readEntityLists = (
    get: Getter,
    bucketKey: string,
    id: string
  ): EntityLists | undefined => {
    const entityAtoms = findEntityAtoms(get, storageAtoms, bucketKey, id);
    if (!entityAtoms) {
      return undefined;
    }

    const lists = new Map<string, string[]>();
    for (const [name, listAtom] of get(entityAtoms.listsAtom)) {
      lists.set(name, get(listAtom));
    }

    return lists;
  };

  /**
   * Stores the prepared entities of one bucket in a single write.
   *
   * 1. A standalone call passes `store.set` to start the write. Subscribers
   *    see the updated fields, lists and bucket order together.
   * 2. During ingestion, the caller passes the outer action's `set`
   *    so that all changed buckets and the result share the same write.
   * 3. An entity that exists keeps its atoms: its fields atom is set, which
   *    does nothing for the reference it holds, and its list atoms are
   *    brought in line (`writeEntityLists`). The bucket's map is not touched.
   * 4. An entity that is new gets new atoms (`createEntityAtoms`) and is put
   *    at the end of a copy of the bucket's map. The map is copied once,
   *    however many entities are new, and put into the bucket's atom at the
   *    end.
   * 5. A bucket that held no entity gets a new atom, which is added to the
   *    map of buckets.
   *
   * @example
   * // posts holds p1.
   * applyBucketWrite(store.set, {
   *   bucketKey: 'posts',
   *   entities: [
   *     { id: 'p1', fields: { id: 'p1', title: 'New' }, lists: new Map() },
   *     { id: 'p2', fields: { id: 'p2' }, lists: new Map() },
   *     { id: 'p3', fields: { id: 'p3' }, lists: new Map() }
   *   ]
   * });
   * // The fields atom of p1 now holds { id: 'p1', title: 'New' }.
   * // The bucket gets one new map. A subscriber to the order of posts
   * // sees ['p1', 'p2', 'p3'] once.
   *
   * @param set - The setter of the store or the current action.
   * @param write - The bucket key and prepared entity changes.
   * @returns Nothing.
   */
  const applyBucketWrite = createBatchedWrite((get, set, write: BucketWrite) => {
    const { bucketKey, entities } = write;

    const buckets = get(storageAtoms.bucketsAtom);
    const bucketAtom = buckets.get(bucketKey);
    const currentEntities = bucketAtom ? get(bucketAtom) : NO_ENTITIES;

    // Copied on the first new entity only.
    let nextEntities: Map<string, EntityAtoms> | undefined;

    for (const entityWrite of entities) {
      const entityAtoms =
        currentEntities.get(entityWrite.id) ?? nextEntities?.get(entityWrite.id);

      if (!entityAtoms) {
        nextEntities ??= new Map(currentEntities);
        nextEntities.set(entityWrite.id, createEntityAtoms(set, entityWrite));
        continue;
      }

      set(entityAtoms.fieldsAtom, entityWrite.fields);
      writeEntityLists(get, set, entityAtoms, entityWrite.lists);
    }

    if (!nextEntities) {
      return;
    }

    if (bucketAtom) {
      set(bucketAtom, nextEntities);
      return;
    }

    // Created empty and then set: see `NO_FIELDS`.
    const newBucketAtom = atom<BucketEntities>(NO_ENTITIES);
    set(newBucketAtom, nextEntities);

    const nextBuckets = new Map<string, BucketAtom>(buckets);
    nextBuckets.set(bucketKey, newBucketAtom);
    set(storageAtoms.bucketsAtom, nextBuckets);
  });

  /**
   * Removes an entity and its bucket together when the last id is removed.
   *
   * 1. Remove the id and its entity atoms from the bucket.
   * 2. If that was the last id, remove the bucket in the same write.
   *
   * @example
   * applyEntityRemoval(store.set, 'posts', 'p1');
   *
   * @param set - The setter of the store or the current action.
   * @param bucketKey - The bucket that owns the entity.
   * @param id - The id to remove.
   * @returns `true` if removed, otherwise `false`.
   */
  const applyEntityRemoval = createBatchedWrite(
    (get, set, bucketKey: string, id: string): boolean => {
      return removeEntity({ get, set }, storageAtoms, bucketKey, id);
    }
  );

  /**
   * Batches all bucket changes and the result of one ingest
   * into a single Jotai action.
   *
   * 1. Reuse the same setter across buckets so subscribers receive
   *    one notification after all changes have been applied.
   * 2. Check for the presence of `result` because `undefined` is a
   *    valid replacement value.
   *
   * @param set - The setter of the store or the current action.
   * @param ingestWrite - The prepared changes for this ingest.
   * @returns Nothing.
   */
  const applyIngest = createBatchedWrite(
    (_get, set, ingestWrite: IngestWrite) => {
      for (const bucketWrite of ingestWrite.buckets) {
        applyBucketWrite(set, bucketWrite);
      }

      if (Object.hasOwn(ingestWrite, 'result')) {
        set(storageAtoms.rootResultAtom, ingestWrite.result);
      }
    }
  );

  /**
   * Binds the prepared storage operations to a Jotai store or action.
   *
   * 1. With a store, each write runs independently and can notify
   *    subscribers separately.
   * 2. Inside a synchronous action, all operations use the action's
   *    `get` and `set`. Subscribers see the final state when the
   *    action completes.
   *
   * @param atomAccess - The store or the current action's getter and setter.
   * @returns The bound graph store.
   */
  function bindGraphStore(atomAccess: AtomAccess): GraphStore {
    return {
      readEntity: (bucketKey, id) =>
        readEntityFields(atomAccess.get, bucketKey, id),

      writeEntities: (bucketKey, entities) =>
        applyBucketWrite(atomAccess.set, { bucketKey, entities }),

      removeEntity: (bucketKey, id) =>
        applyEntityRemoval(atomAccess.set, bucketKey, id),

      readEntityLists: (bucketKey, id) =>
        readEntityLists(atomAccess.get, bucketKey, id),

      readResult: () => atomAccess.get(storageAtoms.rootResultAtom),

      writeIngest: ingestWrite => applyIngest(atomAccess.set, ingestWrite)
    };
  }

  return bindGraphStore;
};
