import { atom, createStore } from 'jotai/vanilla';
import { afterEach, expect, test, vi } from 'vitest';
import {
  createGraphAdapter,
  type GraphBucketMapFromSchema,
  type GraphResultFromSchema
} from '../../adapter';
import * as storage from '../../adapter/common/atom-graph-registry';
import * as actions from '../../adapter/common/create-batched-write';
import { createRelationResolver } from '../../adapter/common/schema-relations';
import * as selectors from '../../adapter/core/runtime/api/selectors';
import { prepareJotaiRuntime } from '../../adapter/core/runtime/build-adapter';
import { collectGarbage } from '../shared/garbage-collector';
import { createSeedSchemas } from '../shared/graph-schema';

const root = [createSeedSchemas().post];
const post = { bucketKey: 'posts', id: 'p1' } as const;

/**
 * Prepares a graph that the test can bind to several stores.
 *
 * @returns The runtime for the seed post schema.
 */
const prepare = () =>
  prepareJotaiRuntime<
    GraphBucketMapFromSchema<typeof root>,
    GraphResultFromSchema<typeof root>
  >(createRelationResolver([root]));

/**
 * Builds a normalized payload for the same post in each store.
 *
 * @param title - The title used to distinguish store snapshots.
 * @param [comments=[]] - The comment ids linked to the post.
 * @returns The post bucket, an empty comments bucket and the post id list.
 */
const payload = (title: string, comments: string[] = []) => ({
  entities: { comments: {}, posts: { p1: { id: 'p1', title, comments } } },
  result: ['p1']
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('store and action bindings reuse the prepared graph', () => {
  const runtime = prepare();
  const createStorageAtoms = vi.spyOn(storage, 'createStorageAtoms');
  const reads = vi.spyOn(selectors, 'buildSelectors');
  const writes = vi.spyOn(actions, 'createBatchedWrite');

  const store = createStore();
  runtime.forStore(store);
  runtime.forAtomAccess({ get: store.get, set: store.set });

  expect(createStorageAtoms).not.toHaveBeenCalled();
  expect(reads).not.toHaveBeenCalled();
  expect(writes).not.toHaveBeenCalled();
});

test('two bindings return the same atom for the same post', () => {
  const runtime = prepare();
  const first = runtime.forStore(createStore());
  const second = runtime.forStore(createStore());

  const row = first.graph.selectors.entityAtom('posts', 'p1');
  expect(second.graph.selectors.entityAtom('posts', 'p1')).toBe(row);
});

test('entityRecord reads the post from the bound store', () => {
  const runtime = prepare();
  const first = runtime.forStore(createStore());
  const second = runtime.forStore(createStore());
  first.ingestPayload(payload('A'));
  second.ingestPayload(payload('B'));

  expect(first.graph.query.bucket('posts').entityRecord('p1')?.title).toBe('A');
  expect(second.graph.query.bucket('posts').entityRecord('p1')?.title).toBe('B');
});

test('each query returns the result from its own store', () => {
  const runtime = prepare();
  const empty = runtime.forStore(createStore());
  const store = createStore();
  const loaded = runtime.forStore(store);
  const { resultAtom } = runtime.readAtoms;

  const ingested = loaded.ingestPayload(payload('B'));

  expect(ingested?.resultAtom).toBe(resultAtom);
  expect(store.get(resultAtom)).toEqual(['p1']);
  expect(loaded.graph.query.result()).toBe(store.get(resultAtom));
  expect(empty.graph.query.result()).toBeUndefined();
});

test('an update succeeds only in the store that has the post', () => {
  const runtime = prepare();
  const loaded = createStore();
  const empty = createStore();
  runtime.forStore(loaded).ingestPayload(payload('original'));

  const row = runtime.readAtoms.entityAtom('posts', 'p1');
  const edit = atom(null, (get, set) => {
    const { crud } = runtime.forAtomAccess({ get, set });
    return crud.update({ ...post, partial: { title: 'edited' } });
  });

  expect(loaded.set(edit)).toBe(true);
  expect(empty.set(edit)).toBe(false);
  expect(empty.get(row)).toBeUndefined();
});

test('relation writes use the store running the action', () => {
  const runtime = prepare();
  const empty = createStore();
  const loaded = createStore();
  runtime.forStore(loaded).ingestPayload(payload('Post', ['c1']));

  const ids = runtime.readAtoms.relationIdListAtom('posts', 'p1', 'comments');
  const link = atom(null, (get, set) => {
    const { relationOps } = runtime.forAtomAccess({ get, set });
    return relationOps.prependIds({
      ...post,
      relationPath: 'comments',
      ids: ['c2']
    });
  });

  expect(empty.set(link)).toBe(false);
  expect(loaded.set(link)).toBe(true);
  expect(loaded.get(ids)).toEqual(['c2', 'c1']);
});

test('one action sends one final snapshot', ({ onTestFinished }) => {
  const runtime = prepare();
  const store = createStore();
  const row = runtime.readAtoms.entityAtom('posts', 'p1');
  const editing = atom(true);
  const view = atom(get => ({ title: get(row)?.title, editing: get(editing) }));
  const notify = vi.fn();
  onTestFinished(store.sub(view, () => notify(store.get(view))));

  const save = atom(null, (get, set) => {
    const graph = runtime.forAtomAccess({ get, set });
    graph.ingestPayload(payload('draft'));
    graph.crud.update({ ...post, partial: { title: 'saved' } });
    set(editing, false);
  });

  store.set(save);
  expect(notify).toHaveBeenCalledExactlyOnceWith({
    title: 'saved',
    editing: false
  });
});

test('a linked post resolves different comments in each store', () => {
  const runtime = prepare();
  const a = createStore();
  const b = createStore();
  runtime.forStore(a).ingestPayload(payload('A', ['c1']));
  runtime.forStore(b).ingestPayload(payload('B', ['c2']));

  const { linkedEntityAtom } = runtime.readAtoms;
  const linkedPost = linkedEntityAtom('posts', 'p1');
  const comments = atom(get => {
    const current = get(linkedPost);
    return current && get(current.comments);
  });

  expect(a.get(comments)?.[0]).toBe(linkedEntityAtom('comments', 'c1'));
  expect(b.get(comments)?.[0]).toBe(linkedEntityAtom('comments', 'c2'));
});

test('two public adapters on one store have separate graphs', () => {
  const store = createStore();
  const first = createGraphAdapter({ schema: root, store });
  const second = createGraphAdapter({ schema: root, store });

  first.ingestPayload(payload('A'));

  expect(first.graph.query.result()).toEqual(['p1']);
  expect(second.graph.query.result()).toBeUndefined();
});

test('a prepared runtime releases an unused store', async () => {
  const runtime = prepare();
  /**
   * Loads a store without keeping a strong reference in the test.
   *
   * @returns A weak reference used to check whether the store is collected.
   */
  function temporaryStore() {
    const store = createStore();
    runtime.forStore(store).ingestPayload(payload('temporary'));
    return new WeakRef(store);
  }

  const unused = temporaryStore();
  await collectGarbage();

  // Keep the runtime alive while the store is collected.
  expect(runtime.forStore(createStore()).graph.query.result()).toBeUndefined();
  expect(unused.deref()).toBeUndefined();
});
