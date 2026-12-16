import { expect } from 'chai';
import { createCoreStore } from '../src/state';
import type { CoreState } from '../src/state';
import type { Component } from '../src/protocol/types';

const comp = (id: string, component: string, extra: Record<string, unknown> = {}): Component => ({
  id,
  component,
  ...extra,
});

describe('createCoreStore', () => {
  it('createSurface + upsertComponents', () => {
    const s = createCoreStore();
    s.getState().createSurface({ id: 'demo', catalogId: 'basic' });
    s.getState().upsertComponents('demo', [
      comp('root', 'Column', { children: ['t1'] }),
      comp('t1', 'Text', { text: 'hi' }),
    ]);
    const st = s.getState();
    expect(st.surfaces['demo']).to.deep.equal({ id: 'demo', catalogId: 'basic' });
    expect(Object.keys(st.componentsBySurface['demo'])).to.deep.equal(['root', 't1']);
  });

  it('upsert 同 id 后到覆盖先到', () => {
    const s = createCoreStore();
    s.getState().createSurface({ id: 'd', catalogId: 'basic' });
    s.getState().upsertComponents('d', [comp('t', 'Text', { text: 'old' })]);
    s.getState().upsertComponents('d', [comp('t', 'Text', { text: 'new' })]);
    expect(s.getState().componentsBySurface['d']['t']).to.deep.include({ text: 'new' });
  });

  it('多 surface 隔离', () => {
    const s = createCoreStore();
    s.getState().createSurface({ id: 'a', catalogId: 'basic' });
    s.getState().createSurface({ id: 'b', catalogId: 'basic' });
    s.getState().upsertComponents('a', [comp('root', 'Column')]);
    s.getState().upsertComponents('b', [comp('root', 'Row')]);
    const st = s.getState();
    expect(st.componentsBySurface['a']['root'].component).to.equal('Column');
    expect(st.componentsBySurface['b']['root'].component).to.equal('Row');
  });

  it('applyDataModel upsert + setDataModelValueAtPath 双向写', () => {
    const s = createCoreStore();
    s.getState().createSurface({ id: 'd', catalogId: 'basic' });
    s.getState().applyDataModel({ surfaceId: 'd', path: '/user', value: { name: 'Alice' } });
    s.getState().setDataModelValueAtPath('d', '/user/age', 30);
    expect(s.getState().dataModelBySurface['d']).to.deep.equal({
      user: { name: 'Alice', age: 30 },
    });
  });

  it('deleteSurface 级联清理组件表 + 数据', () => {
    const s = createCoreStore();
    s.getState().createSurface({ id: 'd', catalogId: 'basic' });
    s.getState().upsertComponents('d', [comp('root', 'Column')]);
    s.getState().applyDataModel({ surfaceId: 'd', value: { x: 1 } });
    s.getState().deleteSurface('d');
    const st = s.getState();
    expect(st.surfaces['d']).to.equal(undefined);
    expect(st.componentsBySurface['d']).to.equal(undefined);
    expect(st.dataModelBySurface['d']).to.equal(undefined);
  });

  it('addError 累积', () => {
    const s = createCoreStore();
    s.getState().addError({ message: 'e1' });
    s.getState().addError({ message: 'e2' });
    expect(s.getState().errors.map((e) => e.message)).to.deep.equal(['e1', 'e2']);
  });
});

describe('CoreStore 原语语义（包内最小 store）', () => {
  it('每次 setState 替换状态对象并同步通知，监听器拿到新状态与上一状态', () => {
    const s = createCoreStore();
    const before = s.getState();
    const seen: Array<[CoreState, CoreState]> = [];
    s.subscribe((state, previousState) => seen.push([state, previousState]));
    s.getState().addError({ message: 'e1' });
    expect(s.getState()).to.not.equal(before);
    expect(seen).to.have.length(1);
    expect(seen[0][0]).to.equal(s.getState());
    expect(seen[0][1]).to.equal(before);
  });

  it('计算结果与当前状态相同时不通知；局部状态浅合并，replace 整体替换', () => {
    const s = createCoreStore();
    let notified = 0;
    s.subscribe(() => {
      notified += 1;
    });
    s.setState((st) => st);
    expect(notified).to.equal(0);

    s.setState({ errors: [{ message: 'e' }] });
    expect(s.getState().errors).to.have.length(1);
    expect(s.getState().surfaces).to.deep.equal({});
    expect(notified).to.equal(1);

    const replaced = { ...s.getInitialState(), errors: [{ message: 'r' }] };
    s.setState(replaced, true);
    expect(s.getState()).to.equal(replaced);
    expect(notified).to.equal(2);
  });

  it('解除订阅后不再通知；getInitialState 保持创建时的状态', () => {
    const s = createCoreStore();
    const initial = s.getState();
    expect(s.getInitialState()).to.equal(initial);
    let calls = 0;
    const unsubscribe = s.subscribe(() => {
      calls += 1;
    });
    s.getState().addError({ message: 'e1' });
    unsubscribe();
    unsubscribe();
    s.getState().addError({ message: 'e2' });
    expect(calls).to.equal(1);
    expect(s.getInitialState()).to.equal(initial);
    expect(s.getInitialState().errors).to.deep.equal([]);
    expect(s.getState().errors).to.have.length(2);
  });
});
