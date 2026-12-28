import { describe, expect, test } from 'vitest';
import { atom, createStore } from 'jotai/vanilla';
import { createStorageAtoms } from '../../../adapter/common/atom-graph-registry';
import { prepareJotaiGraphStore } from '../../../adapter/common/jotai-graph-store';
import {
  createAtomCache,
  getOrCreateCachedAtom
} from '../../../adapter/core/cache';
import { createGraphSelectors } from '../../../adapter/core/selectors';
import { collectGarbage, nextTask } from '../../shared/garbage-collector';
import { createSeedGraphAdapter } from '../../shared/graph-schema';
import { seedGraph } from '../graph-seed';

/**
 * What the adapter keeps in memory for its selector atoms.
 *
 * 1. A selector atom is remembered so that the same slice gives the same
 *    atom. It is remembered weakly: an atom that nobody holds any more is
 *    given up, and with it the last value it computed.
 * 2. An atom that somebody holds (a variable, a mounted reader, another
 *    atom) is never given up, so its identity is stable for as long as it
 *    matters.
 * 3. Giving an atom up can never show stale data. Asking again creates a
 *    new atom that reads the store like the first one did.
 *
 * These tests run the garbage collector for real (see `collectGarbage`).
 */

describe('the memory of the selector atoms', () => {
  test('a selector atom that nobody holds is given up', async () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);

    // Read once, and keep nothing but a weak reference to the atom.
    const weakAtom = new WeakRef(adapter.selectors.entityAtom('posts', 'p1'));
    adapter.store.get(adapter.selectors.entityAtom('posts', 'p1'));

    await collectGarbage();

    expect(weakAtom.deref()).toBeUndefined();
    // Asking again works as before.
    expect(
      adapter.store.get(adapter.selectors.entityAtom('posts', 'p1'))
    ).toEqual({ id: 'p1', title: 'Post 1', comments: ['c1'] });
  });
});

/**
 * INTERNAL: reaches below the public API on purpose, to hand in a record
 * whose lifetime the test can follow.
 */
/**
 * INTERNAL: the cache that remembers the selector atoms, on its own.
 */
describe('the atom cache (internal)', () => {
  test('it drops the entry of an atom that was given up, and the levels that led to it', async () => {
    const cache = createAtomCache<number>();
    const held = getOrCreateCachedAtom(cache, ['posts', 'p1'], () => atom(1));
    getOrCreateCachedAtom(cache, ['posts', 'p2'], () => atom(2));
    getOrCreateCachedAtom(cache, ['users', 'u1'], () => atom(3));

    await collectGarbage();
    // One more task for the callbacks of the last collection.
    await nextTask();

    // Only the path of the atom that is held is left.
    expect([...cache.root.children.keys()]).toEqual(['posts']);
    expect([
      ...(cache.root.children.get('posts')?.children.keys() ?? [])
    ]).toEqual(['p1']);
    expect(getOrCreateCachedAtom(cache, ['posts', 'p1'], () => atom(9))).toBe(
      held
    );
  });
});

describe('the memory of a removed entity (internal)', () => {
  test('its record is given up once nobody holds it', async () => {
    const store = createStore();
    const storageAtoms = createStorageAtoms();
    const bindGraphStore = prepareJotaiGraphStore(storageAtoms);
    const graphStore = bindGraphStore(store);
    const readAtoms = createGraphSelectors(storageAtoms);

    /**
     * Writes and reads the post without keeping its fields alive in the test.
     *
     * 1. Read the post through the entity, fields and relation path selectors.
     * 2. Keep only a weak reference so the test can observe collection after
     *    the post is removed.
     *
     * @returns A weak reference to the fields of the first post.
     */
    const writeAndRead = (): WeakRef<object> => {
      const fields = { id: 'p1', title: 'Post 1' };
      graphStore.writeEntities('posts', [
        { id: 'p1', fields, lists: new Map() },
        { id: 'p2', fields: { id: 'p2' }, lists: new Map() }
      ]);

      // A reader looked at the entity once, through every selector.
      store.get(readAtoms.entityAtom('posts', 'p1'));
      store.get(readAtoms.entityFieldsAtom('posts', 'p1'));
      store.get(readAtoms.relationPathListAtom('posts', 'p1'));

      return new WeakRef(fields);
    };

    const weakRecord = writeAndRead();
    await collectGarbage();

    // Stored: the store holds the record.
    expect(weakRecord.deref()).toBeDefined();

    graphStore.removeEntity('posts', 'p1');
    await collectGarbage();

    expect(weakRecord.deref()).toBeUndefined();
  });
});
